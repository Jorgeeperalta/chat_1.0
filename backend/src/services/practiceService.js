/**
 * @file Modo práctica de idioma en notas de voz
 * @description Para una nota de voz y un idioma elegido devuelve, frase por frase:
 *   - el texto original con su inicio y fin en el audio (para re-escuchar solo esa frase),
 *   - la traducción al idioma elegido,
 *   - una guía para pronunciar el ORIGINAL escrita para quien habla el idioma elegido
 *     (caso ELE: escucho en español, leo en inglés y repito en español).
 * Lo genera Mistral una sola vez por nota e idioma (tabla voice_practice).
 */
const config = require('../config');
const logger = require('../utils/logger');
const { models } = require('../models');
const mistralAudioService = require('./mistralAudioService');
const translationService = require('./translationService');
const storageService = require('./storageService');

const MAX_SEGMENTS = 80;
const PRACTICE_TIMEOUT_MS = 100 * 1000; // la app espera 2 minutos (Modo práctica y Aprender)
const AUDIO_TYPES = { webm: 'audio/webm', ogg: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac' };

class PracticeError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

// Pedidos en curso ("mensaje:idioma"): dos toques seguidos esperan la misma respuesta
const inFlight = new Map();

/**
 * Frases con tiempos de la nota. Las notas anteriores a esta función no las tienen:
 * se vuelve a transcribir el audio guardado (una sola vez) y se guardan.
 */
const ensureSegments = async (message, sourceLanguage) => {
  if (Array.isArray(message.transcription_segments) && message.transcription_segments.length) {
    return message.transcription_segments;
  }

  if (message.audio_url && mistralAudioService.isConfigured) {
    const audio = await storageService.readLocalFile(message.audio_url);
    if (audio) {
      const extension = String(message.audio_url).split('.').pop().toLowerCase();
      try {
        const { text, segments } = await mistralAudioService.transcribe(audio, {
          fileName: `nota.${extension}`,
          mimeType: AUDIO_TYPES[extension] || 'audio/webm',
          languageCode: sourceLanguage?.code,
        });
        if (segments.length) {
          await message.update({
            transcription_segments: segments,
            audio_transcription: message.audio_transcription || text || null,
          });
          return segments;
        }
      } catch (error) {
        logger.warn(`⚠️ No se pudo re-transcribir la nota ${message.id} para practicar: ${error.message}`);
      }
    }
  }

  // Sin tiempos: toda la transcripción como una sola frase (se escucha la nota entera)
  const text = String(message.audio_transcription || '').trim();
  return text ? [{ start: null, end: null, text }] : [];
};

const buildPrompt = (sourceName, learnerName, texts) => [
  {
    role: 'system',
    content: [
      'You help people practise languages with real voice messages.',
      `The learner speaks ${learnerName}. The voice message is in ${sourceName}.`,
      'For EACH input segment return, in the same order:',
      `- "translation": a natural ${learnerName} translation of that segment.`,
      `- "pronunciation": how to pronounce the ORIGINAL ${sourceName} segment, written for a ${learnerName} speaker:`,
      '  always in Latin letters, with syllables separated by hyphens and the stressed syllable of every word',
      '  with two or more syllables in CAPITALS.',
      `  If ${learnerName} is written in Latin letters, respell the sounds with ${learnerName} spelling habits, never keeping`,
      `  letters or accents of the original that a ${learnerName} reader would misread.`,
      '  Otherwise use simple, phonetic Latin syllables (like Japanese romaji).',
      '  Example for an English speaker reading Spanish: "Mañana, ¿cómo estás?" -> "mah-NYAH-nah, KOH-moh ehs-TAHS".',
      '  If the original is not in Latin script, start from its standard romanization (pinyin with tone marks, Hepburn, etc.).',
      '  Transcribe exactly the words of that segment, in the original language: never translate, add, drop or reorder words.',
      'If both languages are the same, "translation" repeats the segment and "pronunciation" still splits syllables and marks stress.',
      'Answer ONLY with JSON: {"segments":[{"translation":"...","pronunciation":"..."}]} with exactly one item per input segment.',
    ].join('\n'),
  },
  { role: 'user', content: JSON.stringify({ segments: texts }) },
];

/**
 * Traducción y guía de pronunciación de cada frase, en una sola consulta a Mistral
 */
/**
 * Pide a Mistral un JSON {"segments":[...]} con un ítem por frase (modo práctica y Aprender)
 * @param {Array} messages - Prompt de chat
 * @param {number} expected - Cantidad de frases enviadas
 * @returns {Promise<Array<Object>>}
 */
const completeSegments = async (messages, expected) => {
  const response = await translationService.apiClient.post('/chat/completions', {
    model: config.mistral.practiceModel,
    messages,
    response_format: { type: 'json_object' },
    temperature: 0.2,
    max_tokens: 4000,
  }, {
    // Hasta 4000 tokens de JSON: con muchas frases pasa los 30 s del cliente de traducción
    timeout: PRACTICE_TIMEOUT_MS,
  });

  const content = response.data?.choices?.[0]?.message?.content || '{}';
  let items = [];
  try {
    items = JSON.parse(content).segments || [];
  } catch {
    throw new PracticeError('practice_generation_failed', 502);
  }
  if (!Array.isArray(items) || items.length !== expected) {
    logger.warn(`⚠️ Mistral devolvió ${items?.length} frases de ${expected}`);
    if (!Array.isArray(items) || !items.length) throw new PracticeError('practice_generation_failed', 502);
  }
  return items;
};

const generate = async (segments, sourceLanguage, targetLanguage) => {
  const texts = segments.map(segment => segment.text);
  const items = await completeSegments(
    buildPrompt(sourceLanguage?.name || 'the original language', targetLanguage.name, texts),
    texts.length
  );

  return segments.map((segment, index) => ({
    start: segment.start,
    end: segment.end,
    text: segment.text,
    translation: String(items[index]?.translation || '').trim(),
    pronunciation: String(items[index]?.pronunciation || '').trim(),
  }));
};

/**
 * Modo práctica de una nota de voz
 * @param {Object} params
 * @param {number} params.messageId
 * @param {number} params.userId - Quien practica (debe ser integrante del chat)
 * @param {string} params.languageCode - Idioma elegido (traducción y guía)
 * @returns {Promise<Object>} { messageId, sourceLanguage, targetLanguage, segments }
 */
const getPractice = async ({ messageId, userId, languageCode }) => {
  const message = await models.Message.findByPk(messageId);
  if (!message || message.is_deleted || message.message_type !== 'audio') {
    throw new PracticeError('message_not_found', 404);
  }
  const membership = await models.UserConversation.findOne({
    where: { user_id: userId, conversation_id: message.conversation_id, left_at: null },
    attributes: ['user_id'],
  });
  if (!membership) throw new PracticeError('forbidden', 403);

  const targetLanguage = await models.Language.findByCode(String(languageCode || '').toLowerCase());
  if (!targetLanguage) throw new PracticeError('invalid_language', 400);

  const sourceLanguageId = message.audio_transcription_language_id || message.original_language_id;
  const sourceLanguage = sourceLanguageId ? await models.Language.findByPk(sourceLanguageId) : null;

  const result = (segments) => ({
    messageId: message.id,
    sourceLanguage: sourceLanguage?.code || null,
    targetLanguage: targetLanguage.code,
    segments,
  });

  // Registro para rachas/XP (se cuenta aunque venga de la caché)
  await models.PracticeLog.create({ user_id: userId, message_id: message.id, language_id: targetLanguage.id });

  const cached = await models.VoicePractice.findOne({
    where: { message_id: message.id, language_id: targetLanguage.id },
  });
  if (cached) return result(cached.segments);

  const key = `${message.id}:${targetLanguage.id}`;
  if (!inFlight.has(key)) {
    inFlight.set(key, (async () => {
      const segments = (await ensureSegments(message, sourceLanguage)).slice(0, MAX_SEGMENTS);
      if (!segments.length) throw new PracticeError('no_transcription', 409);
      const practice = await generate(segments, sourceLanguage, targetLanguage);
      await models.VoicePractice.upsert({ message_id: message.id, language_id: targetLanguage.id, segments: practice });
      logger.info(`🗣️ Modo práctica: nota ${message.id} -> ${targetLanguage.code} (${practice.length} frases)`);
      return practice;
    })().finally(() => inFlight.delete(key)));
  }
  return result(await inFlight.get(key));
};

module.exports = { getPractice, PracticeError, buildPrompt, completeSegments };
