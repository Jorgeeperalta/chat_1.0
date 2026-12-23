/**
 * @file Timbre de las videollamadas
 * @description Sabe a quién le está sonando cada llamada, para cortar el timbre en todos lados
 * (sin "timbre fantasma"):
 *   - quien llama corta antes de que atiendan -> 'call_ended' (cancelled) y push "llamada perdida"
 *   - nadie atiende en 45 s                   -> 'call_ended' (missed) y push "llamada perdida"
 *   - alguien rechaza                         -> 'call_declined' a quien llama; sus otros dispositivos dejan de sonar
 *   - alguien atiende                         -> sus otros dispositivos dejan de sonar ('call_dismissed')
 * Con la app cerrada, el push de la llamada se repite cada RING_PUSH_EVERY_MS mientras suena:
 * una PWA no puede hacer sonar un timbre continuo, pero así suena varias veces.
 * En memoria (un solo servidor): si se reinicia, el timbre corta solo a los 45 s en cada teléfono.
 */
const logger = require('../utils/logger');
const pushService = require('./pushService');
const { userRoom } = require('../utils/socketRooms');

const RING_MS = 45 * 1000;
const RING_PUSH_EVERY_MS = 6 * 1000;

/** conversationId -> { callerId, caller, conversation, ringing: Set<userId>, timers } */
const calls = new Map();

const emitTo = (io, userId, event, data) => io?.to(userRoom(userId)).emit(event, data);

const stopTimers = (call) => {
  clearTimeout(call.timeout);
  clearInterval(call.repeat);
};

/**
 * Termina el timbre de una llamada
 * @param {'cancelled'|'missed'|'answered'|'declined'} reason
 */
const finish = (io, conversationId, reason) => {
  const call = calls.get(Number(conversationId));
  if (!call) return;
  calls.delete(Number(conversationId));
  stopTimers(call);

  const pending = [...call.ringing];
  for (const userId of pending) {
    emitTo(io, userId, 'call_ended', { conversationId: Number(conversationId), reason });
  }
  // A quien no atendió le queda el aviso de llamada perdida (reemplaza a la notificación que sonaba)
  if (reason === 'cancelled' || reason === 'missed') {
    pushService.notifyMissedCallInBackground({ caller: call.caller, conversation: call.conversation, recipientIds: pending });
  }
  logger.info(`📵 Timbre de la llamada en la conversación ${conversationId} terminado (${reason})`);
};

/**
 * Empieza a sonar una llamada nueva
 * @param {Object} params
 * @param {Object} params.io
 * @param {Object} params.caller - Usuario que llama
 * @param {Object} params.conversation - id, type, name
 * @param {number[]} params.recipientIds
 * @param {Object} params.invite - Datos del aviso 'call_started'
 */
const startRinging = ({ io, caller, conversation, recipientIds, invite }) => {
  const conversationId = Number(conversation.id);
  const previous = calls.get(conversationId);
  if (previous) stopTimers(previous);

  const call = {
    callerId: Number(caller.id),
    caller,
    conversation,
    ringing: new Set(recipientIds.map(Number)),
  };
  calls.set(conversationId, call);

  for (const userId of call.ringing) emitTo(io, userId, 'call_started', invite);

  // El aviso se arma con varias consultas: si mientras tanto cortaron, atendieron o rechazaron,
  // no se manda (llegaría después del de "llamada perdida", con el mismo tag, y lo reemplazaría)
  const stillRinging = (userId) => calls.get(conversationId) === call && call.ringing.has(Number(userId));
  const ringByPush = () => {
    if (!call.ringing.size) return;
    pushService.notifyIncomingCallInBackground({ io, caller, conversation, recipientIds: [...call.ringing], stillRinging });
  };
  ringByPush();
  call.repeat = setInterval(ringByPush, RING_PUSH_EVERY_MS);
  call.timeout = setTimeout(() => finish(io, conversationId, 'missed'), RING_MS);
};

/**
 * Alguien atendió (pidió el token para entrar): deja de sonarle en sus otros dispositivos.
 * En un chat privado la llamada ya no suena más.
 */
const answered = (io, conversationId, userId) => {
  const call = calls.get(Number(conversationId));
  if (!call || Number(userId) === call.callerId || !call.ringing.has(Number(userId))) return;
  call.ringing.delete(Number(userId));
  emitTo(io, userId, 'call_dismissed', { conversationId: Number(conversationId), reason: 'answered' });
  pushService.closeCallNotificationInBackground(userId, conversationId);
  // En un chat privado, o si ya no le suena a nadie, la llamada dejó de sonar
  if (call.conversation.type !== 'group' || !call.ringing.size) finish(io, conversationId, 'answered');
};

/**
 * Rechazó la llamada: deja de sonarle y se le avisa a quien llama
 * @returns {boolean} false si no había una llamada sonándole
 */
const declined = (io, conversationId, user) => {
  const call = calls.get(Number(conversationId));
  if (!call || !call.ringing.has(Number(user.id))) return false;
  call.ringing.delete(Number(user.id));
  emitTo(io, user.id, 'call_dismissed', { conversationId: Number(conversationId), reason: 'declined' });
  pushService.closeCallNotificationInBackground(user.id, conversationId);
  emitTo(io, call.callerId, 'call_declined', {
    conversationId: Number(conversationId),
    user: { id: user.id, username: user.username, first_name: user.first_name, last_name: user.last_name },
    // Ya no le suena a nadie: en un chat privado, la llamada no va a ser atendida
    everyoneDeclined: call.ringing.size === 0,
  });
  if (!call.ringing.size) finish(io, conversationId, 'declined');
  return true;
};

/**
 * Quien llama cortó: si todavía le sonaba a alguien, se corta el timbre ("llamada perdida")
 * @returns {boolean}
 */
const cancelled = (io, conversationId, userId) => {
  const call = calls.get(Number(conversationId));
  if (!call || Number(userId) !== call.callerId) return false;
  finish(io, conversationId, 'cancelled');
  return true;
};

/** ¿Le está sonando esta llamada a este usuario? */
const isRinging = (conversationId, userId) => Boolean(calls.get(Number(conversationId))?.ringing.has(Number(userId)));

module.exports = {
  RING_MS,
  RING_PUSH_EVERY_MS,
  startRinging,
  answered,
  declined,
  cancelled,
  isRinging,
};
