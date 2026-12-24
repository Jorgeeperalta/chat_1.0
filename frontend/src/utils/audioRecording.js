/**
 * @file Formatos de grabación de audio
 * @description Compartido por las notas de voz del chat (MessageInput) y la sala Aprender.
 */

// Formatos de grabación en orden de preferencia (Chrome/Firefox: webm/ogg con opus; Safari: mp4/aac)
export const AUDIO_MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

/**
 * Elige un formato de grabación soportado por el navegador
 * @returns {string} Tipo MIME o '' para usar el predeterminado del navegador
 */
export const getSupportedAudioMimeType = () => {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  return AUDIO_MIME_CANDIDATES.find(type => MediaRecorder.isTypeSupported(type)) || '';
};

/** "audio/webm;codecs=opus" -> "webm", "audio/mp4" -> "m4a" */
export const audioExtensionFor = (mimeType) => {
  const base = String(mimeType || '').split(';')[0];
  return { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[base] || 'webm';
};
