/**
 * @file Botón "atrás" de Android (app con Capacitor)
 * @description Sin esto, Android cierra la app con el botón o el gesto de volver. Orden:
 *   1. si hay algo abierto (diálogo, menú, asistente IA), lo cierra;
 *   2. en la lista de chats o en el login, minimiza la app (como WhatsApp, no la cierra);
 *   3. si no, vuelve a la pantalla anterior; si no hay, va a la lista de chats.
 * En la web no hace nada.
 */
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';

// Pantallas "de inicio": volver desde acá sale de la app
const ROOT_ROUTES = new Set(['home', 'login']);

/** Vuetify cierra el diálogo o menú de arriba con Escape (los "persistent" no se cierran) */
const closeTopOverlay = () => {
  if (!document.querySelector('.v-overlay--active')) return false;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
};

/**
 * @param {import('vue-router').Router} router
 */
export const setupBackButton = (router) => {
  if (!Capacitor.isNativePlatform()) return;

  App.addListener('backButton', ({ canGoBack }) => {
    if (closeTopOverlay()) return;

    const name = router.currentRoute.value.name;
    if (ROOT_ROUTES.has(name)) {
      App.minimizeApp();
      return;
    }
    if (canGoBack) {
      router.back();
      return;
    }
    router.replace({ name: 'home' });
  });
};
