/**
 * Notificaciones push: se carga dentro del service worker generado por vite-plugin-pwa
 * (workbox.importScripts en vite.config.js). Corre aunque la app esté cerrada.
 */

// Textos en el idioma del teléfono (los mismos idiomas que la app)
const TEXTS = {
  es: { poll: "Encuesta", newMessage: 'Tienes un mensaje nuevo', audio: 'Mensaje de voz', image: 'Foto', video: 'Video', file: 'Archivo', call: 'Videollamada entrante', missed_call: 'Videollamada perdida' },
  en: { poll: "Poll", newMessage: 'You have a new message', audio: 'Voice message', image: 'Photo', video: 'Video', file: 'File', call: 'Incoming video call', missed_call: 'Missed video call' },
  pt: { poll: "Enquete", newMessage: 'Você tem uma nova mensagem', audio: 'Mensagem de voz', image: 'Foto', video: 'Vídeo', file: 'Arquivo', call: 'Videochamada recebida', missed_call: 'Videochamada perdida' },
  fr: { poll: "Sondage", newMessage: 'Vous avez un nouveau message', audio: 'Message vocal', image: 'Photo', video: 'Vidéo', file: 'Fichier', call: 'Appel vidéo entrant', missed_call: 'Appel vidéo manqué' },
  de: { poll: "Umfrage", newMessage: 'Du hast eine neue Nachricht', audio: 'Sprachnachricht', image: 'Foto', video: 'Video', file: 'Datei', call: 'Eingehender Videoanruf', missed_call: 'Verpasster Videoanruf' },
  it: { poll: "Sondaggio", newMessage: 'Hai un nuovo messaggio', audio: 'Messaggio vocale', image: 'Foto', video: 'Video', file: 'File', call: 'Videochiamata in arrivo', missed_call: 'Videochiamata persa' },
};
const ICONS = { poll: '📊', audio: '🎤', image: '📷', video: '🎥', file: '📎', call: '📹', missed_call: '📵' };
const text = (key) => {
  const language = String(self.navigator?.language || 'en').toLowerCase().split('-')[0];
  return (TEXTS[language] || TEXTS.en)[key];
};

// Número del ícono de la app (Android, iPhone con la app instalada, escritorio)
const setBadge = async (count) => {
  if (typeof count !== 'number') return;
  try {
    if (count > 0) await self.navigator.setAppBadge?.(count);
    else await self.navigator.clearAppBadge?.();
  } catch { /* el sistema no admite número en el ícono */ }
};

// Borra las notificaciones mostradas de un chat (con el tag conversation-<id>)
const closeNotifications = async (tag) => {
  const notifications = await self.registration.getNotifications(tag ? { tag } : undefined);
  notifications.forEach(notification => notification.close());
};

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }

  // El chat se leyó en otro dispositivo: borrar su notificación y actualizar el número
  if (data.type === 'read') {
    event.waitUntil(Promise.all([closeNotifications(data.tag), setBadge(data.unreadTotal)]));
    return;
  }
  // La llamada se atendió o rechazó en otro dispositivo: borrar su notificación
  if (data.type === 'close') {
    event.waitUntil(closeNotifications(data.tag));
    return;
  }

  const title = data.title || 'Converxar';
  // Voz, foto, video o archivo: se nombra en el idioma del teléfono (y se suma el texto, si tiene)
  const media = ICONS[data.kind] && `${ICONS[data.kind]} ${data.caption || text(data.kind)}`;
  const body = media ? `${data.sender ? `${data.sender}: ` : ''}${media}` : data.body;
  const options = {
    body: body || text('newMessage'),
    icon: '/icons/pwa-192x192.png',
    badge: '/icons/pwa-192x192.png',
    tag: data.tag || 'converxar',
    // Aunque reemplace a la notificación anterior del mismo chat, vuelve a sonar y vibrar
    renotify: true,
    silent: data.silent === true,
    vibrate: data.vibrate || [200, 100, 200],
    timestamp: Date.now(),
    data: { url: data.url || '/home' },
    // Una llamada queda en pantalla hasta que se toque
    requireInteraction: data.kind === 'call',
  };

  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    setBadge(data.unreadTotal),
  ]));
});

// Al tocar la notificación: abrir (o enfocar) la app en ese chat
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/home', self.location.origin).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const appWindow = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (appWindow) {
      // La app abre el chat con su router (sin recargar): ver services/pushNotifications.js
      appWindow.postMessage({ type: 'open-url', url });
      await appWindow.focus();
      return;
    }
    await self.clients.openWindow(url);
  })());
});
