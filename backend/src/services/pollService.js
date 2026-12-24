/**
 * @file Encuestas en grupos
 * @description
 *  - Cualquier integrante del grupo crea una encuesta (pregunta + 2 a 10 opciones). Aparece en el
 *    chat como un mensaje de tipo 'poll' (content = la pregunta, para vistas previas y push).
 *  - La pregunta y las opciones se traducen con Mistral a los idiomas de los integrantes y quedan
 *    guardadas (question_translations / text_translations): la segunda vez no se vuelve a traducir.
 *    Un idioma que falte se traduce al pedir la encuesta.
 *  - Un voto por persona, que no se cambia. El voto apunta al id de la opción, nunca al texto.
 *  - En las anónimas nunca se devuelve quién votó qué: solo totales (y a cada uno, su propio voto).
 *  - Cierre: a mano (autor o admin del grupo) o automático al pasar closes_at.
 *  - Borrar: autor o admin, y solo si nadie votó.
 * Evento en vivo (sala del grupo): 'poll_updated' { pollId, conversationId, total_votes, counts, closed, closed_at }.
 */
const logger = require('../utils/logger');
const { models, sequelize } = require('../models');
const translationService = require('./translationService');
const receiptService = require('./receiptService');
const pushService = require('./pushService');
const { getReadingLanguageId } = require('./messageTranslationService');

const MAX_QUESTION_LENGTH = 300;
const MAX_OPTION_LENGTH = 100;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 10;

class PollError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const languageCodeById = async (id) => (id ? (await models.Language.findByPk(id, { attributes: ['code'] }))?.code : null);

/** El grupo y la membresía del usuario (404 si no es un grupo, 403 si no es integrante) */
const loadMembership = async (conversationId, userId) => {
  const conversation = await models.Conversation.findByPk(conversationId, { attributes: ['id', 'type', 'name'] });
  if (!conversation || conversation.type !== 'group') throw new PollError('group_not_found', 404);
  const membership = await models.UserConversation.findOne({
    where: { user_id: userId, conversation_id: conversationId, left_at: null },
  });
  if (!membership) throw new PollError('not_a_member', 403);
  return { conversation, membership };
};

const loadPoll = async (conversationId, pollId) => {
  const poll = await models.Poll.findOne({ where: { id: pollId, conversation_id: conversationId } });
  if (!poll) throw new PollError('poll_not_found', 404);
  return poll;
};

const loadOptions = (pollId) => models.PollOption.findAll({ where: { poll_id: pollId }, order: [['position', 'ASC'], ['id', 'ASC']] });

/** Votos por opción: { [optionId]: n } y el total */
const countVotes = async (pollId) => {
  const rows = await models.PollVote.findAll({
    where: { poll_id: pollId },
    attributes: ['option_id', [sequelize.fn('COUNT', sequelize.col('id')), 'votes']],
    group: ['option_id'],
    raw: true,
  });
  const counts = {};
  let total = 0;
  for (const row of rows) {
    counts[row.option_id] = Number(row.votes);
    total += Number(row.votes);
  }
  return { counts, total };
};

// ============================================
// Traducción (se guarda en la encuesta: cada idioma se traduce una sola vez)
// ============================================

const inFlight = new Map();

/**
 * Traduce pregunta y opciones a los idiomas que falten
 * @param {Object} poll
 * @param {Object[]} options
 * @param {string[]} languageCodes
 */
const translatePoll = async (poll, options, languageCodes) => {
  const sourceCode = (await languageCodeById(poll.source_language_id)) || 'es';
  const missing = [...new Set(languageCodes)].filter(code => code && code !== sourceCode
    && !(poll.question_translations && poll.question_translations[code]));

  for (const code of missing) {
    const key = `${poll.id}:${code}`;
    if (!inFlight.has(key)) {
      inFlight.set(key, (async () => {
        const translate = async (text) => (await translationService.translate(text, sourceCode, code, { useCache: true })).translatedText;
        const [question, ...texts] = await Promise.all([poll.question, ...options.map(option => option.text)].map(translate));
        // Se relee antes de guardar: otro idioma pudo guardarse mientras tanto
        await poll.reload();
        await poll.update({ question_translations: { ...(poll.question_translations || {}), [code]: question } });
        await Promise.all(options.map(async (option, index) => {
          await option.reload();
          await option.update({ text_translations: { ...(option.text_translations || {}), [code]: texts[index] } });
        }));
      })().finally(() => inFlight.delete(key)));
    }
    try {
      await inFlight.get(key);
      // El objeto de quien esperaba puede ser otro: se relee para ver la traducción guardada
      await poll.reload();
      await Promise.all(options.map(option => option.reload()));
    } catch (error) {
      // Sin traducción se muestra el original: la encuesta sigue funcionando
      logger.warn(`⚠️ No se pudo traducir la encuesta ${poll.id} a ${code}: ${error.message}`);
    }
  }
};

/** Idiomas en que leen los integrantes del grupo */
const memberLanguageCodes = async (conversationId) => {
  const participants = await models.UserConversation.findAll({
    where: { conversation_id: conversationId, left_at: null },
    include: [{ model: models.User, as: 'user', attributes: ['id', 'preferred_language_id', 'native_language_id'] }],
  });
  const ids = [...new Set(participants.map(({ user }) => getReadingLanguageId(user)).filter(Boolean))];
  if (!ids.length) return [];
  const languages = await models.Language.findAll({ where: { id: ids }, attributes: ['code'] });
  return languages.map(language => language.code);
};

const translateInBackground = (poll, options) => {
  setImmediate(async () => {
    try {
      await translatePoll(poll, options, await memberLanguageCodes(poll.conversation_id));
    } catch (error) {
      logger.warn(`⚠️ Error al traducir la encuesta ${poll.id}: ${error.message}`);
    }
  });
};

// ============================================
// Respuesta para un usuario
// ============================================

/**
 * La encuesta como la ve un usuario: en su idioma, con los totales y su propio voto.
 * Nunca incluye quién votó (eso es solo /voters, y solo en las no anónimas).
 */
const serialize = ({ poll, options, counts, total, myVote, languageCode, membership, userId }) => {
  const translated = (translations, original) => (languageCode && translations?.[languageCode]) || original;
  const closed = poll.isClosed();
  const isAdmin = membership?.role === 'admin';
  const isAuthor = Number(poll.author_id) === Number(userId);
  return {
    id: poll.id,
    conversation_id: poll.conversation_id,
    message_id: poll.message_id,
    author_id: poll.author_id,
    question: translated(poll.question_translations, poll.question),
    question_original: poll.question,
    anonymous: Boolean(poll.anonymous),
    closes_at: poll.closes_at,
    closed_at: poll.closed_at,
    closed,
    created_at: poll.created_at,
    total_votes: total,
    my_option_id: myVote?.option_id ?? null,
    options: options.map(option => {
      const votes = counts[option.id] || 0;
      return {
        id: option.id,
        text: translated(option.text_translations, option.text),
        text_original: option.text,
        position: option.position,
        votes,
        percent: total ? Math.round((votes / total) * 100) : 0,
      };
    }),
    can_close: !closed && (isAuthor || isAdmin),
    can_delete: total === 0 && (isAuthor || isAdmin),
  };
};

const userLanguageCode = (user) => languageCodeById(getReadingLanguageId(user));

const buildForUser = async ({ poll, user, membership, translate = true }) => {
  const options = await loadOptions(poll.id);
  const languageCode = await userLanguageCode(user);
  // Su idioma todavía no está traducido (por ejemplo, entró al grupo después): se traduce ahora
  if (translate && languageCode) await translatePoll(poll, options, [languageCode]);
  const [{ counts, total }, myVote] = await Promise.all([
    countVotes(poll.id),
    models.PollVote.findOne({ where: { poll_id: poll.id, user_id: user.id }, attributes: ['option_id'] }),
  ]);
  return serialize({ poll, options, counts, total, myVote, languageCode, membership, userId: user.id });
};

/** Aviso en vivo a la sala del grupo: totales por opción y estado (sin votantes) */
const broadcast = async (io, poll) => {
  const { counts, total } = await countVotes(poll.id);
  io?.to(String(poll.conversation_id)).emit('poll_updated', {
    pollId: poll.id,
    conversationId: poll.conversation_id,
    total_votes: total,
    counts,
    closed: poll.isClosed(),
    closed_at: poll.closed_at,
  });
};

// ============================================
// Operaciones
// ============================================

const parseCloseDate = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new PollError('invalid_closes_at', 400);
  if (date <= new Date()) throw new PollError('closes_at_in_past', 400);
  return date;
};

/**
 * Crea la encuesta y su mensaje en el chat
 * @returns {Promise<{poll: Object, message: Object}>}
 */
const create = async ({ io, user, conversationId, question, options, anonymous = true, closesAt = null }) => {
  const { membership } = await loadMembership(conversationId, user.id);

  const text = String(question || '').trim();
  if (!text) throw new PollError('question_required', 400);
  if (text.length > MAX_QUESTION_LENGTH) throw new PollError('question_too_long', 400);
  if (!Array.isArray(options)) throw new PollError('invalid_options', 400);
  const optionTexts = options.map(option => String(option ?? '').trim());
  if (optionTexts.length < MIN_OPTIONS || optionTexts.length > MAX_OPTIONS) throw new PollError('invalid_option_count', 400);
  if (optionTexts.some(option => !option)) throw new PollError('option_required', 400);
  if (optionTexts.some(option => option.length > MAX_OPTION_LENGTH)) throw new PollError('option_too_long', 400);
  if (new Set(optionTexts.map(option => option.toLowerCase())).size !== optionTexts.length) {
    throw new PollError('duplicate_options', 400);
  }
  const closesAtDate = parseCloseDate(closesAt);
  const sourceLanguageId = user.native_language_id || getReadingLanguageId(user) || null;

  const { poll, message, optionRows } = await sequelize.transaction(async (transaction) => {
    const created = await models.Message.create({
      conversation_id: conversationId,
      sender_id: user.id,
      message_type: 'poll',
      content: text,
      original_language_id: sourceLanguageId,
    }, { transaction });
    const newPoll = await models.Poll.create({
      conversation_id: conversationId,
      message_id: created.id,
      author_id: user.id,
      question: text,
      source_language_id: sourceLanguageId,
      anonymous: Boolean(anonymous),
      closes_at: closesAtDate,
    }, { transaction });
    const rows = await models.PollOption.bulkCreate(
      optionTexts.map((option, index) => ({ poll_id: newPoll.id, text: option, position: index })),
      { transaction }
    );
    return { poll: newPoll, message: created, optionRows: rows };
  });

  // Igual que cualquier mensaje: último mensaje del chat, no leídos, aviso en vivo, recibos y push
  await models.Message.touchConversation(message);
  const participants = await models.UserConversation.findAll({
    where: { conversation_id: conversationId, left_at: null },
    attributes: ['user_id'],
  });
  for (const { user_id: participantId } of participants) {
    if (participantId !== user.id) await models.UserConversation.incrementUnreadCount(participantId, conversationId);
  }
  const fullMessage = await models.Message.findByIdWithDetails(message.id);
  io?.to(String(conversationId)).emit('new_attachment_message', {
    message: fullMessage,
    clientMessageId: null,
    conversationId: Number(conversationId),
  });
  receiptService.onNewMessageInBackground({ io, message });
  pushService.notifyNewMessageInBackground({ io, message });

  // No bloquea la respuesta: los idiomas que falten se traducen al pedir la encuesta
  // Se releen de la base: según el motor, bulkCreate no devuelve los ids de las filas
  translateInBackground(poll, await loadOptions(poll.id));
  logger.info(`📊 Encuesta ${poll.id} creada por ${user.id} en ${conversationId} (${optionRows.length} opciones)`);

  return {
    poll: await buildForUser({ poll, user, membership, translate: false }),
    message: fullMessage,
  };
};

const getDetail = async ({ user, conversationId, pollId }) => {
  const { membership } = await loadMembership(conversationId, user.id);
  const poll = await loadPoll(conversationId, pollId);
  return buildForUser({ poll, user, membership });
};

const vote = async ({ io, user, conversationId, pollId, optionId }) => {
  const { membership } = await loadMembership(conversationId, user.id);
  const poll = await loadPoll(conversationId, pollId);
  if (poll.isClosed()) throw new PollError('poll_closed', 410);
  const option = await models.PollOption.findOne({ where: { id: optionId, poll_id: poll.id } });
  if (!option) throw new PollError('invalid_option', 400);

  try {
    await sequelize.transaction(async (transaction) => {
      const previous = await models.PollVote.findOne({
        where: { poll_id: poll.id, user_id: user.id },
        transaction,
        ...(sequelize.getDialect() === 'mysql' && { lock: transaction.LOCK.UPDATE }),
      });
      if (previous) throw new PollError('already_voted', 409);
      await models.PollVote.create({ poll_id: poll.id, option_id: option.id, user_id: user.id }, { transaction });
    });
  } catch (error) {
    // Dos votos simultáneos del mismo usuario: el índice único rechaza el segundo
    if (error.name === 'SequelizeUniqueConstraintError') throw new PollError('already_voted', 409);
    throw error;
  }

  await broadcast(io, poll);
  return buildForUser({ poll, user, membership, translate: false });
};

const close = async ({ io, user, conversationId, pollId }) => {
  const { membership } = await loadMembership(conversationId, user.id);
  const poll = await loadPoll(conversationId, pollId);
  if (Number(poll.author_id) !== Number(user.id) && membership.role !== 'admin') throw new PollError('forbidden', 403);
  if (!poll.closed_at) {
    await poll.update({ closed_at: new Date() });
    await broadcast(io, poll);
  }
  return buildForUser({ poll, user, membership, translate: false });
};

/** Borra encuesta y opciones (sin votos) en una transacción */
const destroyPollRows = (poll) => sequelize.transaction(async (transaction) => {
  await models.PollOption.destroy({ where: { poll_id: poll.id }, transaction });
  await poll.destroy({ transaction });
});

const remove = async ({ io, user, conversationId, pollId }) => {
  const { membership } = await loadMembership(conversationId, user.id);
  const poll = await loadPoll(conversationId, pollId);
  if (Number(poll.author_id) !== Number(user.id) && membership.role !== 'admin') throw new PollError('forbidden', 403);
  if (await models.PollVote.count({ where: { poll_id: poll.id } })) throw new PollError('poll_has_votes', 409);
  await destroyPollRows(poll);
  // Y su mensaje en el chat (igual que borrar un mensaje)
  if (poll.message_id) {
    await models.Message.softDelete(poll.message_id);
    io?.to(String(poll.conversation_id)).emit('message_deleted', {
      conversationId: poll.conversation_id,
      messageId: poll.message_id,
    });
  }
};

/**
 * Borrar el mensaje de una encuesta desde el menú del mensaje: mismas reglas (sin votos).
 * Los permisos (autor o admin) ya los controla la ruta de mensajes.
 * @returns {Promise<boolean>} false si el mensaje no era de una encuesta
 */
const removeForMessage = async (messageId) => {
  const poll = await models.Poll.findOne({ where: { message_id: messageId } });
  if (!poll) return false;
  if (await models.PollVote.count({ where: { poll_id: poll.id } })) throw new PollError('poll_has_votes', 409);
  await destroyPollRows(poll);
  return true;
};

/** Quién votó una opción (solo en las encuestas no anónimas) */
const voters = async ({ user, conversationId, pollId, optionId }) => {
  await loadMembership(conversationId, user.id);
  const poll = await loadPoll(conversationId, pollId);
  if (poll.anonymous) throw new PollError('anonymous_poll', 403);
  const option = await models.PollOption.findOne({ where: { id: optionId, poll_id: poll.id } });
  if (!option) throw new PollError('invalid_option', 400);
  const votes = await models.PollVote.findAll({
    where: { poll_id: poll.id, option_id: option.id },
    include: [{ model: models.User, as: 'user', attributes: ['id', 'username', 'first_name', 'last_name', 'avatar_url'] }],
    order: [['created_at', 'ASC']],
  });
  return votes.map(row => row.user).filter(Boolean);
};

module.exports = {
  create,
  getDetail,
  vote,
  close,
  remove,
  removeForMessage,
  voters,
  translatePoll,
  PollError,
  MAX_QUESTION_LENGTH,
  MAX_OPTION_LENGTH,
  MIN_OPTIONS,
  MAX_OPTIONS,
};
