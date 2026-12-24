/**
 * @file Asistente de IA de Converxar
 * @description Un chat privado de cada usuario con un tutor de idiomas que además sabe usar la app.
 *  - Contesta en el idioma del usuario (o en el que practica, si están conversando para practicar).
 *  - Usa las últimas CONTEXT_MESSAGES entradas visibles como memoria de la conversación.
 *  - Límite: config.mistral.assistantDailyLimit mensajes del usuario por día (hora de Argentina).
 *    Si Mistral falla no se guarda nada y el intento no cuenta.
 *  - Vaciar la conversación oculta lo de hoy (sigue contando para el límite) y borra lo anterior.
 */
const { Op } = require('sequelize');
const config = require('../config');
const logger = require('../utils/logger');
const { models } = require('../models');
const translationService = require('./translationService');
const { getReadingLanguageId } = require('./messageTranslationService');

const MAX_MESSAGE_LENGTH = 1000;
const CONTEXT_MESSAGES = 20;
const HISTORY_PAGE = 50;
const DAY_OFFSET_MS = 3 * 60 * 60 * 1000; // Argentina: UTC-3 todo el año
const ASSISTANT_TIMEOUT_MS = 80 * 1000; // la app espera 90 s

class AiError extends Error {
  constructor(code, status, extra = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

/** Inicio del día actual en Argentina y cuándo empieza el siguiente */
const dayWindow = (now = new Date()) => {
  const local = new Date(now.getTime() - DAY_OFFSET_MS);
  local.setUTCHours(0, 0, 0, 0);
  const start = new Date(local.getTime() + DAY_OFFSET_MS);
  return { start, resetsAt: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};

/** Cuántos mensajes usó hoy y cuántos le quedan */
const getUsage = async (userId, now = new Date()) => {
  const { start, resetsAt } = dayWindow(now);
  const used = await models.AiMessage.count({
    where: { user_id: userId, role: 'user', created_at: { [Op.gte]: start } },
  });
  const limit = config.mistral.assistantDailyLimit;
  return { limit, used, remaining: Math.max(0, limit - used), resets_at: resetsAt.toISOString() };
};

// Lo que el asistente sabe de la app (para responder "¿cómo hago…?")
const APP_GUIDE = `Converxar is a messaging app where everyone writes and speaks in their own language and the app translates.
Features and where to find them:
- Chats: "Inicio" lists the chats. "Nueva conversación" (button at the top of Inicio or in the side menu) starts a private chat; the icon with people and + creates a group. Messages are translated automatically into each reader's language; the original text can be shown too.
- Messages: use the message menu to reply, edit, delete, copy or see the original. Images and files can be attached with the clip icon; text inside images can be read (OCR).
- Voice notes: hold the microphone button in a chat to record; slide to cancel. Each listener receives the transcription, the translation and a synthesized voice in their language.
- "Modo práctica": on a voice note, the "Modo práctica" button shows it sentence by sentence with translation and a pronunciation guide, to listen and repeat.
- "Aprender" (side menu): say or type something in your language and get it translated into the language you are learning, sentence by sentence, with a pronunciation guide and a voice; it keeps a history you can replay or delete.
- Video calls: the camera icon in a chat starts a call; incoming calls ring and can be accepted or declined; subtitles are translated live into each person's language.
- Settings ("Configuración" > "Preferencias", from the avatar menu): language for translations, theme, notification sound and vibration. The language menu in the top bar also changes the translation language.
- Notifications: the app can send push notifications when closed (the banner in Inicio asks for permission). On iPhone the app must be added to the home screen first.
- Account: "¿Olvidaste tu contraseña?" on the login screen sends a recovery email.
- This assistant: the floating button in Inicio and Aprender; ${'{limit}'} messages per day.
If you are not sure a feature exists, say so honestly instead of inventing it.`;

/**
 * Instrucciones del asistente
 * @param {Object} params
 * @param {string} params.userName
 * @param {string} params.ownLanguage - Idioma del usuario (nombre en inglés)
 * @param {string|null} params.learningLanguage - Idioma que está aprendiendo (si lo eligió en Aprender)
 */
const buildSystemPrompt = ({ userName, ownLanguage, learningLanguage }) => `You are "Converxar IA", a friendly language tutor inside the Converxar app, and you also help people use the app.
The user is ${userName || 'a Converxar user'}. Their language is ${ownLanguage}.${learningLanguage ? ` They are learning ${learningLanguage}.` : ''}

How to answer:
- Reply in ${ownLanguage} by default. If the user writes in another language, or asks to practice a conversation, you may reply in that language; when practicing, add a short note in ${ownLanguage} with corrections only when there are mistakes.
- Teaching: explain grammar, vocabulary, expressions and pronunciation, with short examples. Write pronunciation with Latin letters, syllables split by hyphens and the stressed syllable in CAPITALS. Gently correct mistakes and show the corrected sentence in **bold**.
- App help: answer questions about Converxar using only the guide below. Give short numbered steps.
- Other topics: if the request is unrelated to languages, communication or the app, answer very briefly if it is harmless and invite them to practice; never help with anything harmful.
- Keep answers short and easy to read on a phone: at most about 150 words unless the user asks for more. You may use **bold**, bullet lists ("- ") and numbered lists ("1. "). No tables, no headings, no HTML.
- You cannot see the user's chats, contacts or calls, and you cannot perform actions in the app.

App guide:
${APP_GUIDE.replace('{limit}', String(config.mistral.assistantDailyLimit))}`;

const serialize = (message) => ({
  id: message.id,
  role: message.role,
  content: message.content,
  created_at: message.created_at,
});

/**
 * Historial visible, de lo más viejo a lo más nuevo (para mostrarlo como un chat)
 * @param {number} userId
 * @param {number} [beforeId] - Para cargar mensajes anteriores
 */
const list = async (userId, beforeId) => {
  const where = { user_id: userId, hidden: false };
  if (beforeId) where.id = { [Op.lt]: beforeId };
  const rows = await models.AiMessage.findAll({ where, order: [['id', 'DESC']], limit: HISTORY_PAGE });
  return rows.reverse().map(serialize);
};

const languageName = async (id) => (id ? (await models.Language.findByPk(id))?.name : null);

/**
 * El usuario escribe y el asistente contesta
 * @param {Object} params
 * @param {Object} params.user - Instancia de User
 * @param {string} params.content
 * @param {string} [params.learningLanguageCode] - Idioma que está aprendiendo (opcional)
 * @returns {Promise<{messages: Object[], usage: Object}>} el mensaje del usuario y la respuesta
 */
const send = async ({ user, content, learningLanguageCode }) => {
  const text = String(content || '').trim();
  if (!text) throw new AiError('empty', 400);
  if (text.length > MAX_MESSAGE_LENGTH) throw new AiError('too_long', 400);
  if (!config.mistral.apiKey) throw new AiError('ai_unavailable', 503);

  const usage = await getUsage(user.id);
  if (usage.remaining <= 0) throw new AiError('daily_limit', 429, { usage });

  const learning = learningLanguageCode
    ? await models.Language.findByCode(String(learningLanguageCode).toLowerCase())
    : null;
  const ownLanguage = (await languageName(getReadingLanguageId(user))) || 'Spanish';

  const previous = await models.AiMessage.findAll({
    where: { user_id: user.id, hidden: false },
    order: [['id', 'DESC']],
    limit: CONTEXT_MESSAGES,
  });

  // El mensaje se guarda antes de llamar a Mistral para reservar su lugar en el límite: así varios
  // pedidos simultáneos no pasan todos el control. Cuentan los de hoy hasta este (por id): si con
  // este se pasa, o si Mistral falla, se borra y el intento no cuenta.
  const userMessage = await models.AiMessage.create({ user_id: user.id, role: 'user', content: text });
  const { start } = dayWindow();
  const position = await models.AiMessage.count({
    where: { user_id: user.id, role: 'user', created_at: { [Op.gte]: start }, id: { [Op.lte]: userMessage.id } },
  });
  if (position > usage.limit) {
    await userMessage.destroy();
    throw new AiError('daily_limit', 429, { usage: { ...usage, used: usage.limit, remaining: 0 } });
  }

  const messages = [
    {
      role: 'system',
      content: buildSystemPrompt({
        userName: user.first_name || user.username,
        ownLanguage,
        learningLanguage: learning && learning.name !== ownLanguage ? learning.name : null,
      }),
    },
    ...previous.reverse().map(message => ({ role: message.role, content: message.content })),
    { role: 'user', content: text },
  ];

  let assistantMessage;
  try {
    const started = Date.now();
    const response = await translationService.apiClient.post('/chat/completions', {
      model: config.mistral.assistantModel,
      messages,
      temperature: 0.4,
      max_tokens: 900,
    }, {
      // El cliente de traducción corta a los 30 s; una explicación larga puede tardar más
      timeout: ASSISTANT_TIMEOUT_MS,
    });
    const answer = String(response.data?.choices?.[0]?.message?.content || '').trim();
    if (!answer) throw new AiError('ai_unavailable', 502);
    logger.info(`🤖 Asistente: usuario ${user.id} (${Date.now() - started} ms)`);
    assistantMessage = await models.AiMessage.create({ user_id: user.id, role: 'assistant', content: answer });
  } catch (error) {
    await userMessage.destroy().catch(() => {});
    throw error;
  }

  const used = Math.min(usage.limit, position);
  return {
    messages: [serialize(userMessage), serialize(assistantMessage)],
    usage: { ...usage, used, remaining: Math.max(0, usage.limit - used) },
  };
};

/**
 * Vacía la conversación: borra lo de días anteriores y oculta lo de hoy
 * (así vaciar no reinicia el límite diario)
 */
const clear = async (userId) => {
  const { start } = dayWindow();
  await models.AiMessage.destroy({ where: { user_id: userId, created_at: { [Op.lt]: start } } });
  await models.AiMessage.update({ hidden: true }, { where: { user_id: userId, hidden: false } });
};

module.exports = {
  list,
  send,
  clear,
  getUsage,
  buildSystemPrompt,
  dayWindow,
  AiError,
  MAX_MESSAGE_LENGTH,
};
