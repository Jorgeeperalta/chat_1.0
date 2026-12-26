/**
 * @file Notificaciones de la app nativa (Android, Firebase Cloud Messaging)
 * @description Equivalente de las notificaciones web (services/pushNotifications.js) para la app
 * instalada: no hay service worker; Android muestra la notificación que arma el servidor
 * (backend/src/services/fcmService.js) aunque la app esté cerrada.
 * services/pushNotifications.js deriva acá cuando corre dentro de la app.
 */
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import api from '@/services/api';

const TOKEN_KEY = 'converxar_fcm_token';

export const isNativeApp = () => Capacitor.isNativePlatform();

// Nombres de los canales tal como se ven en Ajustes de Android (idioma del teléfono).
// Los ids tienen que coincidir con CHANNELS de backend/src/services/fcmService.js
const CHANNEL_NAMES = {
  es: { messages: 'Mensajes', messages_silent: 'Mensajes (sin sonido)', calls_ring: 'Videollamadas', calls_silent: 'Videollamadas (sin sonido)' },
  en: { messages: 'Messages', messages_silent: 'Messages (silent)', calls_ring: 'Video calls', calls_silent: 'Video calls (silent)' },
  pt: { messages: 'Mensagens', messages_silent: 'Mensagens (sem som)', calls_ring: 'Videochamadas', calls_silent: 'Videochamadas (sem som)' },
  fr: { messages: 'Messages', messages_silent: 'Messages (silencieux)', calls_ring: 'Appels vidéo', calls_silent: 'Appels vidéo (silencieux)' },
  de: { messages: 'Nachrichten', messages_silent: 'Nachrichten (lautlos)', calls_ring: 'Videoanrufe', calls_silent: 'Videoanrufe (lautlos)' },
  it: { messages: 'Messaggi', messages_silent: 'Messaggi (silenziosi)', calls_ring: 'Videochiamate', calls_silent: 'Videochiamate (silenziose)' },
};

// importance: 5 = suena y aparece arriba de todo, 4 = suena, 2 = sin sonido
const CHANNELS = [
  { id: 'messages', importance: 4, vibration: true },
  { id: 'messages_silent', importance: 2, vibration: false },
  // Timbre de llamada: android/app/src/main/res/raw/llamada.wav (el sonido de un canal no se
  // puede cambiar una vez creado: por eso es un canal nuevo y el viejo "calls" se borra)
  { id: 'calls_ring', importance: 5, vibration: true, sound: 'llamada.wav' },
  { id: 'calls_silent', importance: 2, vibration: false },
];

let permission = 'granted'; // hasta saberlo, sin cartel de "activar notificaciones"
let listenersReady = null;

// Canales de versiones anteriores de la app
const OLD_CHANNELS = ['calls'];

const createChannels = async () => {
  await Promise.all(OLD_CHANNELS.map(id => PushNotifications.deleteChannel({ id }).catch(() => {})));
  const names = CHANNEL_NAMES[String(navigator.language || 'es').toLowerCase().split('-')[0]] || CHANNEL_NAMES.es;
  await Promise.all(CHANNELS.map(channel => PushNotifications.createChannel({
    ...channel,
    name: names[channel.id],
    visibility: 0, // privada: en la pantalla bloqueada no se ve el texto
    lights: true,
  }).catch(() => {})));
};

/** Escuchadores (una sola vez): token nuevo -> servidor */
const setupListeners = () => {
  listenersReady ||= (async () => {
    await PushNotifications.addListener('registration', async ({ value }) => {
      try {
        await api.post('/api/push/native/register', { token: value, platform: Capacitor.getPlatform() }, { silent: true });
        localStorage.setItem(TOKEN_KEY, value);
      } catch (error) {
        console.warn('No se pudo registrar el teléfono para notificaciones:', error?.message);
      }
    });
    await PushNotifications.addListener('registrationError', (error) => {
      console.warn('Firebase no entregó el token de notificaciones:', error?.error);
    });
    await createChannels();
  })();
  return listenersReady;
};

const toPermission = (state) => {
  if (state === 'granted') return 'granted';
  if (state === 'denied') return 'denied';
  return 'default';
};

/** @returns {'granted'|'denied'|'default'} */
export const getNativePermission = () => permission;

/**
 * Pide permiso si todavía no se decidió (Android 13 o más nuevo lo pregunta) y registra el
 * teléfono. A diferencia de la web, se pregunta solo: es lo esperable en una app instalada.
 * @returns {Promise<'granted'|'denied'|'default'>}
 */
export const enableNativePush = async () => {
  let { receive } = await PushNotifications.checkPermissions();
  if (receive === 'prompt' || receive === 'prompt-with-rationale') {
    ({ receive } = await PushNotifications.requestPermissions());
  }
  permission = toPermission(receive);
  if (permission !== 'granted') return permission;
  await setupListeners();
  await PushNotifications.register();
  return permission;
};

/** Al cerrar sesión: el servidor deja de avisarle a este teléfono */
export const disableNativePush = async () => {
  const token = localStorage.getItem(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
  if (token) await api.post('/api/push/native/unregister', { token }, { silent: true }).catch(() => {});
  // Descarta el token: la próxima sesión pide uno nuevo (otra cuenta no hereda este)
  await PushNotifications.unregister().catch(() => {});
};

/**
 * Al tocar una notificación: abrir ese chat o la llamada. Si la app estaba cerrada,
 * Capacitor guarda el toque hasta que se registra este escuchador.
 * @param {import('vue-router').Router} router
 */
export const listenForNativeNotificationTaps = (router) => {
  PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const url = notification?.data?.url;
    if (typeof url === 'string' && url.startsWith('/')) router.push(url);
  });
};

/** Borra de la barra de Android la notificación de un chat que se acaba de leer */
export const closeNativeConversationNotifications = async (conversationId) => {
  try {
    const { notifications } = await PushNotifications.getDeliveredNotifications();
    const tag = `conversation-${conversationId}`;
    const matching = notifications.filter(notification => notification.tag === tag || notification.data?.tag === tag);
    if (matching.length) await PushNotifications.removeDeliveredNotifications({ notifications: matching });
  } catch { /* sin permiso o sin notificaciones */ }
};
