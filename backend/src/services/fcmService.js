/**
 * @file Firebase Cloud Messaging (app nativa de Android/iOS)
 * @description Envía las notificaciones a los teléfonos con la app instalada (Capacitor).
 * Usa la API HTTP v1 de FCM directamente: el acceso se pide firmando un JWT con la clave de la
 * cuenta de servicio (sin firebase-admin, que suma ~100 dependencias al hosting).
 *
 * A diferencia de Web Push, acá no hay service worker que arme el texto en el teléfono: el
 * servidor lo arma en el idioma del usuario, y Android muestra la notificación aunque la app
 * esté cerrada.
 */

const fs = require('fs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const logger = require('../utils/logger');

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const REQUEST_TIMEOUT_MS = 15000;

// Los mismos textos que frontend/public/push-sw.js (notificaciones de la web)
const TEXTS = {
  es: { poll: 'Encuesta', newMessage: 'Tienes un mensaje nuevo', audio: 'Mensaje de voz', image: 'Foto', video: 'Video', file: 'Archivo', call: 'Videollamada entrante', missed_call: 'Videollamada perdida' },
  en: { poll: 'Poll', newMessage: 'You have a new message', audio: 'Voice message', image: 'Photo', video: 'Video', file: 'File', call: 'Incoming video call', missed_call: 'Missed video call' },
  pt: { poll: 'Enquete', newMessage: 'Você tem uma nova mensagem', audio: 'Mensagem de voz', image: 'Foto', video: 'Vídeo', file: 'Arquivo', call: 'Videochamada recebida', missed_call: 'Videochamada perdida' },
  fr: { poll: 'Sondage', newMessage: 'Vous avez un nouveau message', audio: 'Message vocal', image: 'Photo', video: 'Vidéo', file: 'Fichier', call: 'Appel vidéo entrant', missed_call: 'Appel vidéo manqué' },
  de: { poll: 'Umfrage', newMessage: 'Du hast eine neue Nachricht', audio: 'Sprachnachricht', image: 'Foto', video: 'Video', file: 'Datei', call: 'Eingehender Videoanruf', missed_call: 'Verpasster Videoanruf' },
  it: { poll: 'Sondaggio', newMessage: 'Hai un nuovo messaggio', audio: 'Messaggio vocale', image: 'Foto', video: 'Video', file: 'File', call: 'Videochiamata in arrivo', missed_call: 'Videochiamata persa' },
};
const ICONS = { poll: '📊', audio: '🎤', image: '📷', video: '🎥', file: '📎', call: '📹', missed_call: '📵' };

// Canales de Android (los crea la app: frontend/src/native/pushNotifications.js)
const CHANNELS = {
  messages: 'messages',
  messagesSilent: 'messages_silent',
  // Con timbre propio (res/raw/llamada.wav, 6 s): el aviso se repite cada 6 s mientras suena
  // (callRingService), así que suena seguido como un teléfono
  calls: 'calls_ring',
  callsSilent: 'calls_silent',
};

// Una clave mal copiada no debe impedir que arranque el servidor: solo se desactiva FCM
const loadServiceAccount = () => {
  const file = config.push.fcmServiceAccountFile;
  if (!file || !fs.existsSync(file)) {
    logger.warn('⚠️ Notificaciones de la app nativa desactivadas: falta firebase-service-account.json');
    return null;
  }
  try {
    const account = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!account.project_id || !account.client_email || !account.private_key) {
      throw new Error('al archivo le faltan project_id, client_email o private_key');
    }
    return account;
  } catch (error) {
    logger.error(`❌ Notificaciones de la app nativa desactivadas: clave de Firebase inválida (${error.message})`);
    return null;
  }
};

const account = loadServiceAccount();
let accessToken = null; // { value, expiresAt }

const isEnabled = () => Boolean(account);

let accessTokenRequest = null;

/**
 * Token de acceso de Google (dura 1 h; se pide uno nuevo un minuto antes de que venza).
 * Si varios envíos lo piden a la vez (un usuario con dos teléfonos), comparten el pedido.
 */
const getAccessToken = async () => {
  if (accessToken && accessToken.expiresAt > Date.now() + 60 * 1000) return accessToken.value;
  accessTokenRequest ||= requestAccessToken().finally(() => { accessTokenRequest = null; });
  return accessTokenRequest;
};

const requestAccessToken = async () => {
  const tokenUri = account.token_uri || 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    { iss: account.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 },
    account.private_key,
    { algorithm: 'RS256' }
  );
  const response = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(`Google OAuth respondió ${response.status} ${data.error || ''}`.trim());
  }
  accessToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
  return accessToken.value;
};

/**
 * Arma la notificación de FCM a partir del mismo aviso que se manda por Web Push
 * (ver pushService: title, body, kind, caption, sender, tag, url, unreadTotal, silent)
 * @param {Object} payload
 * @param {string} [languageCode] - Idioma del usuario que la recibe
 * @returns {Object} message de la API v1 (sin el token)
 */
const buildMessage = (payload, languageCode) => {
  const texts = TEXTS[String(languageCode || '').toLowerCase().split('-')[0]] || TEXTS.en;
  const media = ICONS[payload.kind] && `${ICONS[payload.kind]} ${payload.caption || texts[payload.kind]}`;
  const body = media ? `${payload.sender ? `${payload.sender}: ` : ''}${media}` : (payload.body || texts.newMessage);
  const isCall = payload.kind === 'call';
  const channel = isCall
    ? (payload.silent ? CHANNELS.callsSilent : CHANNELS.calls)
    : (payload.silent ? CHANNELS.messagesSilent : CHANNELS.messages);

  return {
    notification: { title: payload.title || 'Converxar', body },
    // Al tocarla, la app abre esta dirección (solo texto: FCM no acepta otros tipos en data)
    data: {
      url: String(payload.url || '/home'),
      kind: String(payload.kind || 'message'),
      conversationId: String(payload.conversationId || ''),
      tag: String(payload.tag || ''),
    },
    android: {
      priority: 'HIGH',
      // Una llamada vieja no sirve: si el teléfono estuvo sin señal, que no suene un minuto después
      ttl: isCall ? '60s' : '3600s',
      notification: {
        channel_id: channel,
        // Mismo tag = reemplaza la notificación anterior del chat (o la de "llamada entrante")
        ...(payload.tag && { tag: payload.tag }),
        ...(Number.isInteger(payload.unreadTotal) && { notification_count: payload.unreadTotal }),
        visibility: 'PRIVATE',
      },
    },
  };
};

/**
 * Envía un mensaje a un teléfono
 * @param {string} deviceToken
 * @param {Object} message - Resultado de buildMessage
 * @returns {Promise<'ok'|'invalid'|'error'>} invalid = el token ya no existe (hay que borrarlo)
 */
const send = async (deviceToken, message) => {
  const token = await getAccessToken();
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: { token: deviceToken, ...message } }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.ok) return 'ok';

  const data = await response.json().catch(() => ({}));
  const error = data.error || {};
  const code = (error.details || []).find(detail => detail.errorCode)?.errorCode || error.status || '';
  if (response.status === 404 || code === 'UNREGISTERED'
    || (code === 'INVALID_ARGUMENT' && /registration token/i.test(error.message || ''))) {
    return 'invalid';
  }
  if (response.status === 401) accessToken = null;
  logger.warn(`⚠️ FCM respondió ${response.status} ${code}: ${error.message || ''}`.trim());
  return 'error';
};

module.exports = { isEnabled, buildMessage, send, CHANNELS, TEXTS };
