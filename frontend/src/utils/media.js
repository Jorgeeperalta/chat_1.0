/**
 * @file Utilidades de archivos multimedia
 * @description Resolución de URLs de archivos servidos por el backend (/uploads)
 */

/**
 * Convierte una URL relativa del backend (p. ej. "/uploads/audio/x.webm") en
 * absoluta usando VITE_API_BASE_URL. Sin esto, el navegador la pediría al
 * servidor del frontend (Vite), que no sirve /uploads.
 * @param {string} url - URL devuelta por el backend
 * @returns {string}
 */
export const resolveMediaUrl = (url) => {
  if (!url) return '';
  // Ya es absoluta, o es local del navegador (grabación optimista)
  if (/^(https?:|blob:|data:)/i.test(url)) return url;

  const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
  if (!/^https?:/i.test(base)) return url;

  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
};

const UPLOADS_PATH = /^\/uploads\//;
const HAS_REMOTE_API = /^https?:/i.test(import.meta.env.VITE_API_BASE_URL || '');

/**
 * Pasa a dirección completa todas las rutas "/uploads/..." de una respuesta de la API o de un
 * evento del socket (avatares, audios, adjuntos...), modificando el objeto en el lugar.
 * Solo actúa si la API está en otro origen (la app de Android: ahí "/uploads" apuntaría al
 * propio teléfono). En la web, con rutas relativas, no hace nada.
 * @param {*} value
 * @returns {*} el mismo valor (o la cadena convertida)
 */
export const absolutizeUploads = (value, seen = new WeakSet()) => {
  if (!HAS_REMOTE_API) return value;
  if (typeof value === 'string') return UPLOADS_PATH.test(value) ? resolveMediaUrl(value) : value;
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return value;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return value;
  seen.add(value);
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (typeof item === 'string') {
      if (UPLOADS_PATH.test(item)) value[key] = resolveMediaUrl(item);
    } else if (item && typeof item === 'object') {
      absolutizeUploads(item, seen);
    }
  }
  return value;
};
