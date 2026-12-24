/**
 * @file Denuncias y moderación
 * @description
 *  Usuarios: denuncian un mensaje (de un chat del que son parte) o a un usuario (con quien
 *  comparten algún chat). Se guarda una copia del mensaje. Una sola denuncia pendiente por
 *  persona sobre lo mismo. Quien es denunciado nunca sabe quién lo denunció.
 *  Moderación (panel): el super administrador ve todas; el responsable de una organización, las
 *  de los integrantes de su organización. Acciones: descartar, borrar el mensaje, suspender
 *  (1, 7 o 30 días) o desactivar la cuenta (solo super administrador).
 */
const { Op } = require('sequelize');
const { models } = require('../models');
const { userRoom } = require('../utils/socketRooms');
const { ModerationError } = require('./blockService');
const { REPORT_REASONS, REPORT_ACTIONS } = require('../models/Report');

const SUSPENSION_DAYS = [1, 7, 30];
const MAX_COMMENT_LENGTH = 500;
const PAGE_SIZE = 50;
const USER_FIELDS = ['id', 'username', 'email', 'first_name', 'last_name', 'avatar_url', 'role', 'organization_id', 'is_active', 'suspended_until'];

/** Copia del mensaje tal como estaba al denunciarlo */
const snapshotOf = (message) => ({
  content: message.content,
  translated_content: message.translated_content,
  message_type: message.message_type,
  audio_transcription: message.audio_transcription,
  attachments: (message.attachments || []).map(({ file_url: fileUrl, file_type: fileType, file_name: fileName }) => ({
    file_url: fileUrl, file_type: fileType, file_name: fileName,
  })),
  sent_at: message.created_at,
});

const sharesConversation = async (a, b) => {
  const mine = await models.UserConversation.findAll({ where: { user_id: a }, attributes: ['conversation_id'] });
  if (!mine.length) return false;
  return (await models.UserConversation.count({
    where: { user_id: b, conversation_id: mine.map(row => row.conversation_id) },
  })) > 0;
};

/**
 * Nueva denuncia
 * @param {Object} params
 * @param {Object} params.reporter - Usuario que denuncia
 * @param {'message'|'user'} params.type
 * @param {number} [params.messageId]
 * @param {number} [params.userId]
 * @param {string} params.reason
 * @param {string} [params.comment]
 */
const create = async ({ reporter, type, messageId, userId, reason, comment }) => {
  if (!REPORT_REASONS.includes(reason)) throw new ModerationError('invalid_reason', 400);
  const note = String(comment || '').trim() || null;
  if (note && note.length > MAX_COMMENT_LENGTH) throw new ModerationError('comment_too_long', 400);

  let reportedUserId;
  let message = null;
  if (type === 'message') {
    message = await models.Message.findByPk(messageId, {
      include: [{ model: models.MessageAttachment, as: 'attachments' }],
    });
    if (!message || message.is_deleted) throw new ModerationError('message_not_found', 404);
    const member = await models.UserConversation.findOne({
      where: { user_id: reporter.id, conversation_id: message.conversation_id },
      attributes: ['user_id'],
    });
    if (!member) throw new ModerationError('message_not_found', 404);
    reportedUserId = message.sender_id;
  } else if (type === 'user') {
    reportedUserId = Number(userId);
    if (!(await models.User.findByPk(reportedUserId, { attributes: ['id'] }))) throw new ModerationError('user_not_found', 404);
    if (!(await sharesConversation(reporter.id, reportedUserId))) throw new ModerationError('user_not_found', 404);
  } else {
    throw new ModerationError('invalid_type', 400);
  }
  if (Number(reportedUserId) === Number(reporter.id)) throw new ModerationError('cannot_report_self', 400);

  const duplicate = await models.Report.findOne({
    where: {
      reporter_id: reporter.id,
      status: 'pending',
      ...(type === 'message' ? { message_id: message.id } : { type: 'user', reported_user_id: reportedUserId }),
    },
    attributes: ['id'],
  });
  if (duplicate) throw new ModerationError('already_reported', 409);

  const reported = await models.User.findByPk(reportedUserId, { attributes: ['id', 'organization_id'] });
  const report = await models.Report.create({
    type,
    reporter_id: reporter.id,
    reported_user_id: reportedUserId,
    message_id: message?.id ?? null,
    conversation_id: message?.conversation_id ?? null,
    organization_id: reported?.organization_id ?? null,
    reason,
    comment: note,
    message_snapshot: message ? snapshotOf(message) : null,
  });
  // A quien denuncia solo se le confirma que se recibió (sin datos del denunciado)
  return { id: report.id, status: report.status };
};

// ============================================
// Moderación (panel)
// ============================================

/** Alcance: el super administrador ve todo; el responsable, su organización */
const scopeWhere = (scope) => (scope.superadmin ? {} : { organization_id: scope.organizationId ?? -1 });

const withUsers = async (reports) => {
  const ids = [...new Set(reports.flatMap(report => [report.reporter_id, report.reported_user_id, report.resolved_by]).filter(Boolean))];
  const users = ids.length ? await models.User.findAll({ where: { id: ids }, attributes: USER_FIELDS }) : [];
  const byId = new Map(users.map(user => [user.id, user.toJSON()]));
  const reportedIds = [...new Set(reports.map(report => report.reported_user_id))];
  const counts = reportedIds.length ? await models.Report.findAll({
    where: { reported_user_id: reportedIds },
    attributes: ['reported_user_id', [models.Report.sequelize.fn('COUNT', models.Report.sequelize.col('id')), 'total']],
    group: ['reported_user_id'],
    raw: true,
  }) : [];
  const totalByUser = new Map(counts.map(row => [row.reported_user_id, Number(row.total)]));
  return reports.map(report => ({
    ...report.toJSON(),
    reporter: byId.get(report.reporter_id) || null,
    reported_user: byId.get(report.reported_user_id) || null,
    resolver: report.resolved_by ? byId.get(report.resolved_by) || null : null,
    reports_against_user: totalByUser.get(report.reported_user_id) || 0,
  }));
};

const listForAdmin = async (scope, { status = 'pending', beforeId } = {}) => {
  const where = { ...scopeWhere(scope) };
  if (status !== 'all') where.status = status === 'closed' ? { [Op.in]: ['resolved', 'dismissed'] } : status;
  if (beforeId) where.id = { [Op.lt]: beforeId };
  const reports = await models.Report.findAll({ where, order: [['id', 'DESC']], limit: PAGE_SIZE });
  const pending = await models.Report.count({ where: { ...scopeWhere(scope), status: 'pending' } });
  return { reports: await withUsers(reports), pending };
};

const loadInScope = async (scope, id) => {
  const report = await models.Report.findOne({ where: { id, ...scopeWhere(scope) } });
  if (!report) throw new ModerationError('report_not_found', 404);
  return report;
};

const detailForAdmin = async (scope, id) => {
  const report = await loadInScope(scope, id);
  const [full] = await withUsers([report]);
  // Historial del denunciado (dentro del alcance)
  const history = await models.Report.findAll({
    where: { reported_user_id: report.reported_user_id, id: { [Op.ne]: report.id }, ...scopeWhere(scope) },
    order: [['id', 'DESC']],
    limit: 20,
    attributes: ['id', 'type', 'reason', 'status', 'action', 'created_at'],
  });
  return { ...full, history: history.map(row => row.toJSON()) };
};

/** Corta la sesión en el acto: se desconectan sus sockets (la API ya lo rechaza) */
const disconnectUser = (io, userId) => {
  try { io?.in(userRoom(userId)).disconnectSockets(true); } catch { /* sin socket */ }
};

/**
 * Resolver una denuncia
 * @param {Object} params
 * @param {Object} params.scope - { superadmin, organizationId }
 * @param {number} params.adminId
 * @param {Object} [params.io]
 * @param {number} params.id
 * @param {'dismiss'|'delete_message'|'suspend'|'deactivate'} params.action
 * @param {number} [params.days] - Suspensión: 1, 7 o 30
 * @param {string} [params.note]
 * @returns {Promise<Object>} la denuncia resuelta (y qué se hizo, para la auditoría)
 */
const resolve = async ({ scope, adminId, io, id, action, days, note }) => {
  if (!REPORT_ACTIONS.includes(action)) throw new ModerationError('invalid_action', 400);
  const report = await loadInScope(scope, id);
  if (report.status !== 'pending') throw new ModerationError('already_resolved', 409);
  const target = await models.User.findByPk(report.reported_user_id);

  // A un administrador no se lo modera desde una denuncia; desactivar es solo del super admin
  if (action !== 'dismiss' && target && (target.role === 'superadmin' || (!scope.superadmin && target.role === 'org_admin'))) {
    throw new ModerationError('cannot_moderate_admin', 403);
  }
  if (action === 'deactivate' && !scope.superadmin) throw new ModerationError('forbidden', 403);

  const details = { action };
  if (action === 'delete_message') {
    if (!report.message_id) throw new ModerationError('no_message', 400);
    const message = await models.Message.findByPk(report.message_id);
    if (message && !message.is_deleted) {
      await models.Message.softDelete(message.id);
      io?.to(String(message.conversation_id)).emit('message_deleted', {
        conversationId: message.conversation_id,
        messageId: message.id,
      });
    }
  } else if (action === 'suspend') {
    const length = Number(days);
    if (!SUSPENSION_DAYS.includes(length)) throw new ModerationError('invalid_days', 400);
    const until = new Date(Date.now() + length * 24 * 60 * 60 * 1000);
    await target.update({ suspended_until: until });
    disconnectUser(io, target.id);
    details.days = length;
    details.suspended_until = until.toISOString();
  } else if (action === 'deactivate') {
    await target.update({ is_active: false });
    disconnectUser(io, target.id);
  }

  const resolution = {
    status: action === 'dismiss' ? 'dismissed' : 'resolved',
    action,
    resolution_note: String(note || '').trim().slice(0, MAX_COMMENT_LENGTH) || null,
    resolved_by: adminId,
    resolved_at: new Date(),
  };
  await report.update(resolution);

  // Suspender o desactivar resuelve también las otras denuncias pendientes contra esa persona
  if (action === 'suspend' || action === 'deactivate') {
    const [count] = await models.Report.update(resolution, {
      where: { reported_user_id: report.reported_user_id, status: 'pending', ...scopeWhere(scope) },
    });
    details.also_resolved = count;
  }

  return { report: await detailForAdmin(scope, report.id), target, details };
};

/** Levantar una suspensión antes de tiempo (desde el panel) */
const liftSuspension = async (scope, userId) => {
  const user = await models.User.findByPk(userId);
  if (!user || (!scope.superadmin && Number(user.organization_id) !== Number(scope.organizationId))) {
    throw new ModerationError('user_not_found', 404);
  }
  await user.update({ suspended_until: null });
  return user;
};

module.exports = {
  create,
  listForAdmin,
  detailForAdmin,
  resolve,
  liftSuspension,
  SUSPENSION_DAYS,
  MAX_COMMENT_LENGTH,
};
