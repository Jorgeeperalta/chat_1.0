/**
 * @file Servicio de notificaciones push (Web Push)
 * @description Avisa de los mensajes nuevos a los teléfonos/navegadores que no tienen la app
 * a la vista (cerrada, en segundo plano o con la pantalla bloqueada). El sistema operativo
 * muestra la notificación con su sonido y vibración aunque la app no esté abierta.
 */

const webpush = require('web-push');
const config = require('../config');
const { models } = require('../models');
const logger = require('../utils/logger');
const { userRoom } = require('../utils/socketRooms');
const blockService = require('./blockService');
const fcmService = require('./fcmService');

const MAX_BODY_LENGTH = 120;

// Claves mal copiadas no deben impedir que arranque la app: solo se desactivan las notificaciones
let webEnabled = false;

if (config.push.publicKey && config.push.privateKey) {
  try {
    webpush.setVapidDetails(config.push.subject, config.push.publicKey, config.push.privateKey);
    webEnabled = true;
  } catch (error) {
    logger.error(`❌ Notificaciones push desactivadas: claves VAPID inválidas en el .env (${error.message})`);
  }
} else {
  logger.warn('⚠️ Notificaciones push desactivadas: faltan VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en el .env');
}

// Web Push (navegadores/PWA) o FCM (app nativa): con cualquiera de los dos hay a quién avisar
const isEnabled = () => webEnabled || fcmService.isEnabled();

const getPublicKey = () => (webEnabled ? config.push.publicKey : null);

const displayName = (user) =>
  `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.username || 'Alguien';

const MEDIA_PREVIEW = { audio: '🎤', image: '📷', video: '🎥', file: '📎' };

const messagePreview = (message) => {
  if (message.message_type === 'audio') return '🎤 Mensaje de voz';
  if (message.message_type === 'poll') return `📊 ${String(message.content || '').slice(0, MAX_BODY_LENGTH - 2)}`;
  if (MEDIA_PREVIEW[message.message_type] && !message.content) return MEDIA_PREVIEW[message.message_type];
  const text = String(message.content || '').replace(/\s+/g, ' ').trim();
  return text.length > MAX_BODY_LENGTH ? `${text.slice(0, MAX_BODY_LENGTH - 1)}…` : text;
};

/**
 * ¿Tiene el usuario la app a la vista? Entonces ya ve el mensaje y no hace falta push.
 * Cada pestaña/app informa con el evento 'visibility' si está visible; un socket que
 * todavía no informó se considera visible.
 * @param {import('socket.io').Server} io
 * @param {number} userId
 * @returns {Promise<boolean>}
 */
const isAppVisible = async (io, userId) => {
  if (!io) return false;
  const sockets = await io.in(userRoom(userId)).fetchSockets();
  return sockets.some(socket => socket.data.visible !== false);
};

// Safari (iPhone/Mac) da de baja la suscripción si llega un push que no muestra una notificación:
// a esos dispositivos no se les manda el aviso de "leído"
const isAppleEndpoint = (endpoint) => {
  try { return new URL(endpoint).host.endsWith('push.apple.com'); } catch { return false; }
};

// Chats con una notificación push mostrada y todavía sin leer ("userId:conversationId").
// En memoria: si el servidor se reinicia, a lo sumo queda una notificación sin borrar.
const pendingNotifications = new Set();
const pendingKey = (userId, conversationId) => `${userId}:${conversationId}`;

/**
 * Total de mensajes sin leer de un usuario (el número del ícono de la app)
 * @returns {Promise<number>}
 */
const unreadTotal = async (userId) => {
  const total = await models.UserConversation.sum('unread_count', { where: { user_id: userId, left_at: null } });
  return Number(total) || 0;
};

/**
 * Envía una notificación a todos los dispositivos de un usuario.
 * Borra las suscripciones que el navegador dio de baja (respuestas 404/410).
 * @param {Object} [options]
 * @param {boolean} [options.skipApple] - No enviar a Safari (avisos que no muestran notificación)
 */
const sendToUser = async (userId, payload, options = {}) => {
  await Promise.all([
    webEnabled && sendWebPush(userId, payload, options),
    // "read" y "close" solo borran notificaciones: FCM no puede hacerlo sin código nativo propio
    fcmService.isEnabled() && !payload.type && sendNative(userId, payload),
  ]);
};

/** Idioma del usuario (los textos de la app nativa se arman en el servidor) */
const languageCodeOf = async (userId) => {
  const user = await models.User.findByPk(userId, { attributes: ['id', 'preferred_language_id', 'native_language_id'] });
  const languageId = user?.preferred_language_id || user?.native_language_id;
  const language = languageId ? await models.Language.findByPk(languageId, { attributes: ['code'] }) : null;
  return language?.code || 'es';
};

/**
 * Envía la notificación a los teléfonos con la app nativa (Firebase Cloud Messaging).
 * Borra los tokens que Firebase da por vencidos (app desinstalada, datos borrados).
 */
const sendNative = async (userId, payload) => {
  const devices = await models.DeviceToken.findAll({ where: { user_id: userId } });
  if (!devices.length) return;
  const message = fcmService.buildMessage(payload, await languageCodeOf(userId));
  await Promise.all(devices.map(async (device) => {
    try {
      if (await fcmService.send(device.token, message) === 'invalid') await device.destroy();
    } catch (error) {
      logger.warn(`⚠️ No se pudo enviar la notificación nativa al usuario ${userId}: ${error.message}`);
    }
  }));
};

const sendWebPush = async (userId, payload, { skipApple = false } = {}) => {
  let subscriptions = await models.PushSubscription.findAll({ where: { user_id: userId } });
  if (skipApple) subscriptions = subscriptions.filter(subscription => !isAppleEndpoint(subscription.endpoint));

  await Promise.all(subscriptions.map(async (subscription) => {
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        JSON.stringify(payload),
        { TTL: 60 * 60, urgency: 'high' }
      );
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await subscription.destroy();
      } else {
        logger.warn(`⚠️ No se pudo enviar push al usuario ${userId}: ${error.statusCode || ''} ${error.message}`);
      }
    }
  }));
};

/**
 * Avisa de un mensaje nuevo a los integrantes de la conversación que no tienen la app a la vista.
 * No avisa al remitente, a quien salió del chat, a quien lo silenció ni a quien bloqueó al remitente.
 * @param {Object} params
 * @param {import('socket.io').Server} params.io
 * @param {Object} params.message - Mensaje recién creado
 */
const notifyNewMessage = async ({ io, message }) => {
  if (!isEnabled()) return;

  const conversationId = message.conversation_id;
  const [conversation, sender, members] = await Promise.all([
    models.Conversation.findByPk(conversationId, { attributes: ['id', 'type', 'name'] }),
    models.User.findByPk(message.sender_id, { attributes: ['id', 'username', 'first_name', 'last_name'] }),
    models.UserConversation.findAll({
      where: { conversation_id: conversationId, left_at: null, is_muted: false },
      attributes: ['user_id'],
    }),
  ]);
  if (!conversation) return;

  const senderName = displayName(sender);
  const preview = messagePreview(message);
  const isGroup = conversation.type === 'group';

  const blockers = new Set((await blockService.blockersOf(message.sender_id)).map(Number));
  const recipientIds = members
    .map(member => member.user_id)
    .filter(userId => Number(userId) !== Number(message.sender_id) && !blockers.has(Number(userId)));

  for (const userId of recipientIds) {
    if (await isAppVisible(io, userId)) continue;

    pendingNotifications.add(pendingKey(userId, conversationId));
    const preferences = await models.UserPreference.findOne({
      where: { user_id: userId },
      attributes: ['notification_sound', 'notification_vibration'],
    });

    await sendToUser(userId, {
      title: isGroup ? conversation.name : senderName,
      body: isGroup ? `${senderName}: ${preview}` : preview,
      // El teléfono arma el texto en su idioma: "🎤 Mensaje de voz" / "🎤 Voice message"…
      // Voz, foto, video o archivo: el teléfono lo nombra en su idioma ("🎤 Mensaje de voz", "📷 Photo"…)
      kind: message.message_type,
      caption: message.content || null,
      sender: isGroup ? senderName : null,
      // Una notificación por chat: los mensajes nuevos reemplazan a la anterior (y vuelven a sonar)
      tag: `conversation-${conversationId}`,
      url: `/chat/${conversationId}`,
      conversationId,
      // Número del ícono de la app
      unreadTotal: await unreadTotal(userId),
      silent: preferences?.notification_sound === false,
      vibrate: preferences?.notification_vibration === false ? [] : [200, 100, 200],
    });
  }
};

/**
 * Igual que notifyNewMessage, pero sin esperar ni propagar errores: el envío del mensaje
 * no debe fallar ni demorarse por las notificaciones.
 */
const notifyNewMessageInBackground = (params) => {
  setImmediate(() => {
    notifyNewMessage(params).catch(error =>
      logger.warn(`⚠️ Error al enviar notificaciones push: ${error.message}`)
    );
  });
};

/**
 * Videollamada entrante: avisa a los integrantes que no tienen la app a la vista
 * (los que la tienen abierta reciben el aviso por Socket.io)
 * @param {Object} params
 * @param {Object} params.io
 * @param {Object} params.caller - Usuario que llama
 * @param {Object} params.conversation - id, type, name
 * @param {number[]} params.recipientIds
 * @param {(userId: number) => boolean} [params.stillRinging] - Se consulta justo antes de mandar:
 *   si la llamada terminó mientras tanto, no se manda (pisaría el aviso de "llamada perdida")
 */
const notifyIncomingCall = async ({ io, caller, conversation, recipientIds, stillRinging = () => true }) => {
  if (!isEnabled()) return;
  const callerName = displayName(caller);
  for (const userId of recipientIds) {
    if (!stillRinging(userId) || await isAppVisible(io, userId)) continue;
    const preferences = await models.UserPreference.findOne({
      where: { user_id: userId },
      attributes: ['notification_sound', 'notification_vibration'],
    });
    if (!stillRinging(userId)) continue;
    await sendToUser(userId, {
      title: conversation.type === 'group' ? conversation.name : callerName,
      kind: 'call',
      sender: conversation.type === 'group' ? callerName : null,
      tag: `call-${conversation.id}`,
      // from=push: la app muestra primero Aceptar/Rechazar (ese toque habilita el audio)
      url: `/call/${conversation.id}?join=1&from=push`,
      conversationId: conversation.id,
      // Respeta "sin sonido" / "sin vibración" de la configuración de la app
      silent: preferences?.notification_sound === false,
      vibrate: preferences?.notification_vibration === false ? [] : [400, 200, 400, 200, 400],
    });
  }
};

/**
 * La llamada terminó sin que la atiendan: reemplaza la notificación que sonaba
 * (mismo tag) por "llamada perdida", sin sonido
 */
const notifyMissedCall = async ({ caller, conversation, recipientIds }) => {
  if (!isEnabled()) return;
  const callerName = displayName(caller);
  for (const userId of recipientIds) {
    await sendToUser(userId, {
      title: conversation.type === 'group' ? conversation.name : callerName,
      kind: 'missed_call',
      sender: conversation.type === 'group' ? callerName : null,
      tag: `call-${conversation.id}`,
      url: `/chat/${conversation.id}`,
      conversationId: conversation.id,
      silent: true,
      vibrate: [],
    });
  }
};

const notifyMissedCallInBackground = (params) => {
  setImmediate(() => {
    notifyMissedCall(params).catch(error =>
      logger.warn(`⚠️ Error al avisar la llamada perdida por push: ${error.message}`)
    );
  });
};

/**
 * Atendió o rechazó en un dispositivo: los demás (con la app cerrada) borran la notificación
 * de la llamada. No a Safari: da de baja la suscripción si un push no muestra nada.
 */
const closeCallNotificationInBackground = (userId, conversationId) => {
  if (!isEnabled()) return;
  setImmediate(() => {
    sendToUser(userId, { type: 'close', tag: `call-${conversationId}` }, { skipApple: true }).catch(error =>
      logger.warn(`⚠️ Error al cerrar la notificación de llamada: ${error.message}`)
    );
  });
};

const notifyIncomingCallInBackground = (params) => {
  setImmediate(() => {
    notifyIncomingCall(params).catch(error =>
      logger.warn(`⚠️ Error al avisar la videollamada por push: ${error.message}`)
    );
  });
};

/**
 * El usuario leyó un chat (en cualquier dispositivo): los demás dispositivos borran la
 * notificación de ese chat y actualizan el número del ícono, aunque tengan la app cerrada.
 * Solo si ese chat tenía una notificación mostrada, para no mandar pushes de más.
 * @param {number} userId
 * @param {number} conversationId
 * @param {number} total - Mensajes sin leer que le quedan
 */
const notifyConversationRead = async (userId, conversationId, total) => {
  if (!isEnabled() || !pendingNotifications.delete(pendingKey(userId, conversationId))) return;
  await sendToUser(userId, {
    type: 'read',
    tag: `conversation-${conversationId}`,
    conversationId: Number(conversationId),
    unreadTotal: total,
  }, { skipApple: true });
};

const notifyConversationReadInBackground = (userId, conversationId, total) => {
  setImmediate(() => {
    notifyConversationRead(userId, conversationId, total).catch(error =>
      logger.warn(`⚠️ Error al avisar la lectura por push: ${error.message}`)
    );
  });
};

module.exports = {
  isEnabled,
  unreadTotal,
  notifyConversationRead,
  notifyConversationReadInBackground,
  getPublicKey,
  notifyNewMessage,
  notifyNewMessageInBackground,
  notifyIncomingCallInBackground,
  notifyMissedCallInBackground,
  closeCallNotificationInBackground,
};
