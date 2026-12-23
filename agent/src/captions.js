/**
 * Subtítulos de un segmento final: qué texto recibe cada idioma pedido en la sala.
 *
 * - Si el idioma detectado del segmento ya es el que pidió alguien, ese idioma recibe la
 *   transcripción tal cual (sin pasar por el LLM).
 * - Los demás idiomas se traducen en paralelo. Si una traducción falla, ese idioma se queda sin
 *   ese segmento: la llamada y los demás subtítulos siguen.
 */

import { TrackKind, TrackSource } from '@livekit/rtc-node';
import { SUBTITLE_LANGUAGES, baseLanguage } from './translator.js';

export const CAPTIONS_TOPIC = 'lk.transcription';
// Lo que se va diciendo (interims de Deepgram), en el idioma original y sin traducir: mensajes
// livianos que se pueden perder (el siguiente reemplaza al anterior)
export const INTERIM_TOPIC = 'converxar.interim';
// Como mucho un interim cada este tiempo por persona
export const INTERIM_MIN_INTERVAL_MS = 250;

/**
 * Decide qué interims se mandan: solo si el texto cambió y pasó el intervalo mínimo.
 * Uno por persona que habla; se reinicia al cerrar cada frase.
 */
export class InterimThrottle {
  constructor(minIntervalMs = INTERIM_MIN_INTERVAL_MS) {
    this.minIntervalMs = minIntervalMs;
    this.reset();
  }

  reset() {
    this.lastText = '';
    this.lastSentAt = -Infinity;
  }

  /**
   * @param {string} text
   * @param {number} [now]
   * @returns {boolean} true si hay que mandarlo (y lo registra como enviado)
   */
  shouldSend(text, now = Date.now()) {
    if (!text || text === this.lastText) return false;
    if (now - this.lastSentAt < this.minIntervalMs) return false;
    this.lastText = text;
    this.lastSentAt = now;
    return true;
  }
}

/**
 * Mensaje de un interim (JSON en bytes). segment_id es el mismo que llevará la frase final y
 * sus traducciones: así el cliente reemplaza la fila en lugar de agregar otra.
 */
export const encodeInterim = ({ segmentId, speaker, text, language }) => new TextEncoder().encode(JSON.stringify({
  type: 'interim',
  segment_id: segmentId,
  speaker_identity: speaker.identity,
  speaker_name: speaker.name || speaker.identity,
  original_language: language || '',
  text,
}));
// Atributo del participante con el idioma que quiere ver (lo pone el backend en el token)
export const CAPTIONS_LANGUAGE_ATTRIBUTE = 'captions_language';

/**
 * ¿Es la voz de la persona? Solo se subtitula el micrófono. El audio de una pantalla compartida
 * es otra pista del mismo participante: antes reemplazaba la sesión del micrófono (dejaba de
 * subtitularse a quien compartía) y al dejar de compartir se cortaba del todo.
 * @param {number} kind - TrackKind de la pista
 * @param {number|undefined} source - TrackSource de la publicación (desconocida: se la toma como voz)
 */
export const isSpeechTrack = (kind, source) => kind === TrackKind.KIND_AUDIO
  && (source === undefined || source === TrackSource.SOURCE_MICROPHONE || source === TrackSource.SOURCE_UNKNOWN);

/**
 * Idiomas pedidos por los participantes de la sala (solo los ofrecidos por la app)
 * @param {Iterable<{attributes?: Record<string, string>}>} participants
 * @returns {Set<string>}
 */
export const requestedLanguages = (participants) => {
  const languages = new Set();
  for (const participant of participants) {
    const language = baseLanguage(participant.attributes?.[CAPTIONS_LANGUAGE_ATTRIBUTE]);
    if (SUBTITLE_LANGUAGES.includes(language)) languages.add(language);
  }
  return languages;
};

/**
 * @param {Object} params
 * @param {string} params.text - Segmento final transcrito
 * @param {string} params.detectedLanguage - Idioma dominante del segmento (Deepgram multi)
 * @param {Iterable<string>} params.targets - Idiomas pedidos en la sala
 * @param {import('./translator.js').Translator} params.translator
 * @param {(error: Error, target: string) => void} [params.onError]
 * @returns {Promise<Array<{language: string, text: string, translated: boolean}>>}
 */
export const buildCaptions = async ({ text, detectedLanguage, targets, translator, onError }) => {
  const source = baseLanguage(detectedLanguage);
  const results = await Promise.all([...targets].map(async (target) => {
    if (target === source) return { language: target, text, translated: false };
    if (!translator?.isConfigured) return null;
    try {
      return { language: target, text: await translator.translate(text, target), translated: true };
    } catch (error) {
      onError?.(error, target);
      return null;
    }
  }));
  return results.filter(Boolean);
};
