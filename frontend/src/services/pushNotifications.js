/**
 * @file Notificaciones push
 * @description Suscribe este teléfono/navegador a las notificaciones push del servidor, para
 * recibir los mensajes nuevos (con sonido y vibración) aunque la app esté cerrada.
 * El manejo de la notificación en sí está en public/push-sw.js (service worker).
 * Dentro de la app de Android cada función deriva a native/pushNotifications.js (Firebase).
 */

import api from '@/services/api';
import {
  isNativeApp,
  getNativePermission,
  enableNativePush,
  disableNativePush,
  listenForNativeNotificationTaps,
  closeNativeConversationNotifications,
} from '@/native/pushNotifications';

// En desarrollo no hay service worker: no esperar para siempre a que esté listo
const SERVICE_WORKER_TIMEOUT_MS = 10000;

export const isPushSupported = () => isNativeApp() || (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window
);

/**
 * En iPhone/iPad las notificaciones push solo funcionan con la app agregada a la pantalla de inicio
 */
export const needsInstallForPush = () => {
  if (isNativeApp()) return false;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  return isIos && !isStandalone;
};

/** @returns {'granted'|'denied'|'default'|'unsupported'} */
export const getPushPermission = () => {
  if (isNativeApp()) return getNativePermission();
  return isPushSupported() ? Notification.permission : 'unsupported';
};

const getRegistration = () => Promise.race([
  navigator.serviceWorker.ready,
  new Promise((_, reject) => setTimeout(() => reject(new Error('Service worker no disponible')), SERVICE_WORKER_TIMEOUT_MS)),
]);

const base64UrlToUint8Array = (base64Url) => {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
};

const sameKey = (buffer, key) => {
  if (!buffer) return false;
  const current = new Uint8Array(buffer);
  return current.length === key.length && current.every((byte, index) => byte === key[index]);
};

/**
 * Crea (o reutiliza) la suscripción de este dispositivo y la registra en el servidor.
 * Solo funciona si el permiso ya fue concedido.
 * @returns {Promise<boolean>} true si quedó activa
 */
export const syncPushSubscription = async () => {
  // App instalada: pide el permiso de Android si hace falta y registra el teléfono en Firebase
  if (isNativeApp()) return (await enableNativePush()) === 'granted';
  if (getPushPermission() !== 'granted') return false;

  const { data } = await api.get('/api/push/public-key');
  if (!data.publicKey) return false; // el servidor no tiene push configurado

  const key = base64UrlToUint8Array(data.publicKey);
  const registration = await getRegistration();
  let subscription = await registration.pushManager.getSubscription();

  // Si cambiaron las claves del servidor, la suscripción vieja ya no sirve
  if (subscription && !sameKey(subscription.options?.applicationServerKey, key)) {
    await subscription.unsubscribe();
    subscription = null;
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
  }

  await api.post('/api/push/subscribe', subscription.toJSON());
  return true;
};

/**
 * Pide permiso al usuario y activa las notificaciones. Debe llamarse desde un toque/clic
 * (iPhone no muestra el pedido de permiso de otra forma).
 * @returns {Promise<'granted'|'denied'|'default'|'unsupported'>}
 */
export const enablePushNotifications = async () => {
  if (isNativeApp()) return enableNativePush();
  if (!isPushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'granted') await syncPushSubscription();
  return permission;
};

/**
 * Deja de recibir notificaciones en este dispositivo (p. ej. al cerrar sesión).
 * Debe llamarse con la sesión todavía activa, para avisarle al servidor.
 */
export const disablePushNotifications = async () => {
  if (isNativeApp()) return disableNativePush();
  if (!isPushSupported()) return;
  try {
    const registration = await getRegistration();
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return;
    await api.post('/api/push/unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe();
  } catch (error) {
    console.warn('No se pudieron desactivar las notificaciones push:', error);
  }
};

/**
 * Al tocar una notificación con la app abierta, el service worker pide abrir el chat
 * @param {import('vue-router').Router} router
 */
export const listenForNotificationClicks = (router) => {
  if (isNativeApp()) return listenForNativeNotificationTaps(router);
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type !== 'open-url') return;
    const url = new URL(event.data.url, window.location.origin);
    if (url.origin === window.location.origin) router.push(url.pathname + url.search);
  });
};

/**
 * Borra la notificación de un chat que se acaba de leer. En Android el punto/número del
 * ícono sale de las notificaciones mostradas: si queda la notificación, queda el badge.
 * @param {number|string} conversationId
 */
export const closeConversationNotifications = async (conversationId) => {
  if (isNativeApp()) return closeNativeConversationNotifications(conversationId);
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const notifications = await registration?.getNotifications({ tag: `conversation-${conversationId}` });
    notifications?.forEach(notification => notification.close());
  } catch { /* sin service worker (desarrollo) o sin permiso */ }
};

/**
 * Número del ícono de la app: el total de mensajes sin leer (0 lo borra)
 * @param {number} count
 */
export const setUnreadBadge = async (count) => {
  // Android arma el número del ícono con las notificaciones mostradas
  if (isNativeApp()) return;
  try {
    if (count > 0) await navigator.setAppBadge?.(count);
    else await navigator.clearAppBadge?.();
  } catch { /* el sistema no admite número en el ícono */ }
};
