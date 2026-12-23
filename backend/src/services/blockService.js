/**
 * @file Bloqueo de usuarios
 * @description Si A bloquea a B:
 *  - no pueden escribirse por privado ni llamarse (en ninguna de las dos direcciones; quien
 *    bloqueó tiene que desbloquear para volver a escribir);
 *  - A no recibe notificaciones de los mensajes de B (tampoco en los grupos);
 *  - en los grupos se siguen viendo los dos.
 */
const { Op } = require('sequelize');
const { models } = require('../models');

class ModerationError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

const USER_FIELDS = ['id', 'username', 'first_name', 'last_name', 'avatar_url'];

/** ¿Alguno de los dos bloqueó al otro? */
const isBlockedBetween = async (a, b) => (await models.UserBlock.count({
  where: {
    [Op.or]: [
      { blocker_id: a, blocked_id: b },
      { blocker_id: b, blocked_id: a },
    ],
  },
})) > 0;

const hasBlocked = async (blockerId, blockedId) => (await models.UserBlock.count({
  where: { blocker_id: blockerId, blocked_id: blockedId },
})) > 0;

const block = async (userId, targetId) => {
  if (Number(userId) === Number(targetId)) throw new ModerationError('cannot_block_self', 400);
  const target = await models.User.findByPk(targetId, { attributes: ['id'] });
  if (!target) throw new ModerationError('user_not_found', 404);
  await models.UserBlock.findOrCreate({ where: { blocker_id: userId, blocked_id: targetId } });
};

const unblock = async (userId, targetId) => {
  await models.UserBlock.destroy({ where: { blocker_id: userId, blocked_id: targetId } });
};

/** A quiénes bloqueó (para la lista de Configuración) */
const list = async (userId) => {
  const rows = await models.UserBlock.findAll({ where: { blocker_id: userId }, order: [['created_at', 'DESC']] });
  if (!rows.length) return [];
  const users = await models.User.findAll({ where: { id: rows.map(row => row.blocked_id) }, attributes: USER_FIELDS });
  const byId = new Map(users.map(user => [user.id, user]));
  return rows
    .filter(row => byId.has(row.blocked_id))
    .map(row => ({ ...byId.get(row.blocked_id).toJSON(), blocked_at: row.created_at }));
};

/** Quiénes bloquearon a este usuario (no reciben sus notificaciones) */
const blockersOf = async (userId) => (await models.UserBlock.findAll({
  where: { blocked_id: userId },
  attributes: ['blocker_id'],
})).map(row => row.blocker_id);

/** En un chat privado, la otra persona (null en grupos) */
const otherParticipantOfPrivate = async (conversationId, userId) => {
  const conversation = await models.Conversation.findByPk(conversationId, { attributes: ['id', 'type'] });
  if (!conversation || conversation.type !== 'private') return null;
  const other = await models.UserConversation.findOne({
    where: { conversation_id: conversationId, user_id: { [Op.ne]: userId } },
    attributes: ['user_id'],
  });
  return other?.user_id ?? null;
};

/**
 * ¿Puede escribir o llamar en esta conversación? Solo aplica a los chats privados.
 * @throws {ModerationError} 403 'blocked_by_you' (lo bloqueó él) o 'blocked' (lo bloquearon)
 */
const assertCanContact = async (conversationId, userId) => {
  const otherId = await otherParticipantOfPrivate(conversationId, userId);
  if (!otherId) return;
  if (await hasBlocked(userId, otherId)) throw new ModerationError('blocked_by_you', 403);
  if (await hasBlocked(otherId, userId)) throw new ModerationError('blocked', 403);
};

/** Mensaje para las rutas y el socket */
const BLOCK_MESSAGES = {
  blocked_by_you: 'Bloqueaste a esta persona: desbloqueala para escribirle',
  blocked: 'No podés enviar mensajes ni llamar a esta persona',
};

module.exports = {
  ModerationError,
  BLOCK_MESSAGES,
  isBlockedBetween,
  hasBlocked,
  block,
  unblock,
  list,
  blockersOf,
  otherParticipantOfPrivate,
  assertCanContact,
};
