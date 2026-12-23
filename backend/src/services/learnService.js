/**
 * @file Sala "Aprender"
 * @description El usuario dice (o escribe) algo, normalmente en su idioma, y recibe frase por frase:
 *   - la traducción al idioma que está aprendiendo,
 *   - una guía para pronunciar esa traducción escrita para quien habla su idioma,
 *   - la traducción dicha por una voz de Mistral (para escucharla y repetirla),
 *   - y, si grabó, los tiempos de cada frase en su grabación.
 * Reutiliza el modo práctica (completeSegments) y el pipeline de audio (transcripción y voz).
 */
const { Op } = require('sequelize');
const logger = require('../utils/logger');
const { models } = require('../models');
const mistralAudioService = require('./mistralAudioService');
const storageService = require('./storageService');
const { getReadingLanguageId } = require('./messageTranslationService');
const { completeSegments, PracticeError } = require('./practiceService');

const MAX_TEXT_LENGTH = 500;
const MAX_SEGMENTS = 20;
const HISTORY_PAGE = 30;

/** Separa un texto en frases ("Hola. ¿Cómo estás?" -> ["Hola.", "¿Cómo estás?"]) */
const splitSentences = (text) => (String(text).match(/[^.!?。！？\n]+[.!?。！？]*/g) || [])
  .map(sentence => sentence.trim())
  .filter(Boolean)
  .slice(0, MAX_SEGMENTS);

const buildLearnPrompt = (learnerName, targetName, texts) => [
  {
    role: 'system',
    content: [
      `The learner speaks ${learnerName} and is learning ${targetName}.`,
      `Each input segment was said or written by the learner, usually in ${learnerName} (maybe another language).`,
      'For EACH input segment return, in the same order:',
      `- "translation": how a native would naturally say it in ${targetName}. If the segment is already in ${targetName},`,
      '  repeat it with any mistakes fixed.',
      `- "pronunciation": how to pronounce that ${targetName} translation, written for a ${learnerName} speaker,`,
      '  always in Latin letters, with syllables separated by hyphens and the stressed syllable of every word',
      '  with two or more syllables in CAPITALS.',
      `  If ${learnerName} is written in Latin letters, respell the sounds with ${learnerName} spelling habits, never keeping`,
      `  letters of ${targetName} that a ${learnerName} reader would misread. Otherwise use simple phonetic Latin syllables.`,
      `  If ${targetName} is not written in Latin letters, start from its standard romanization (pinyin with tone marks, Hepburn, etc.).`,
      '  Example for a Spanish speaker learning English: "I\'d like a coffee" -> "aid LAIK a KO-fi".',
      '  Cover exactly the words of the translation: never add, drop or reorder words.',
      'Answer ONLY with JSON: {"segments":[{"translation":"...","pronunciation":"..."}]} with exactly one item per input segment.',
    ].join('\n'),
  },
  { role: 'user', content: JSON.stringify({ segments: texts }) },
];

/** Voz de Mistral diciendo cada traducción (null si no hay voz para ese idioma o falla) */
const synthesizeSegments = async ({ segments, language, gender, userId }) => {
  let voiceId = null;
  try {
    voiceId = await mistralAudioService.pickVoice(language.code, gender);
  } catch (error) {
    logger.warn(`⚠️ Aprender: no se pudo elegir la voz en ${language.code}: ${error.message}`);
  }
  if (!voiceId) return segments.map(() => null);

  const stamp = Date.now();
  return Promise.all(segments.map(async (segment, index) => {
    if (!segment.translation) return null;
    try {
      const audio = await mistralAudioService.synthesize(segment.translation, voiceId);
      const saved = await storageService.saveFile(audio, `aprender_${userId}_${stamp}_${index}.mp3`, 'audio/mpeg', 'audio/tts');
      return saved.url;
    } catch (error) {
      logger.warn(`⚠️ Aprender: no se pudo generar la voz de la frase ${index}: ${error.message}`);
      return null;
    }
  }));
};

const serialize = (item, language) => ({
  id: item.id,
  source_type: item.source_type,
  source_text: item.source_text,
  audio_url: item.audio_url,
  language: language?.code || null,
  segments: item.segments,
  created_at: item.created_at,
});

/**
 * Nueva práctica a partir de una grabación o de un texto
 * @param {Object} params
 * @param {Object} params.user - Instancia de User (idioma propio y voz preferida)
 * @param {string} params.languageCode - Idioma que aprende
 * @param {string} [params.text]
 * @param {{buffer: Buffer, mimetype: string, originalname: string}} [params.audio]
 * @returns {Promise<Object>} LearnItem serializado
 */
const create = async ({ user, languageCode, text, audio }) => {
  const targetLanguage = await models.Language.findByCode(String(languageCode || '').toLowerCase());
  if (!targetLanguage) throw new PracticeError('invalid_language', 400);

  const ownLanguageId = getReadingLanguageId(user);
  const ownLanguage = ownLanguageId ? await models.Language.findByPk(ownLanguageId) : null;

  let segments;
  let sourceText;
  let audioUrl = null;
  let practiced = [];
  let item;

  // Si algo falla después de guardar la grabación o las voces, se borran (no quedan huérfanos)
  try {
    if (audio) {
      if (!mistralAudioService.isConfigured) throw new PracticeError('practice_unavailable', 502);
      const fileName = audio.originalname || 'aprender.webm';
      // El navegador manda "audio/webm;codecs=opus": se guarda con el tipo base (como las notas de voz)
      const mimeType = String(audio.mimetype || 'audio/webm').split(';')[0].trim().toLowerCase();
      const saved = await storageService.saveAudioFile(audio.buffer, fileName, mimeType);
      audioUrl = saved.url;
      // Sin fijar el idioma: puede hablar en el suyo o animarse con el que aprende
      const transcription = await mistralAudioService.transcribe(audio.buffer, { fileName, mimeType });
      segments = transcription.segments.slice(0, MAX_SEGMENTS);
      if (!segments.length && transcription.text) segments = [{ start: null, end: null, text: transcription.text }];
      sourceText = transcription.text || segments.map(segment => segment.text).join(' ');
      // Sin voz: el catch de abajo borra la grabación
      if (!segments.length) throw new PracticeError('no_speech', 422);
    } else {
      sourceText = String(text || '').trim();
      if (!sourceText) throw new PracticeError('empty', 400);
      if (sourceText.length > MAX_TEXT_LENGTH) throw new PracticeError('too_long', 400);
      segments = splitSentences(sourceText).map(sentence => ({ start: null, end: null, text: sentence }));
    }

    const texts = segments.map(segment => segment.text);
    const items = await completeSegments(
      buildLearnPrompt(ownLanguage?.name || 'Spanish', targetLanguage.name, texts),
      texts.length
    );
    practiced = segments.map((segment, index) => ({
      start: segment.start,
      end: segment.end,
      text: segment.text,
      translation: String(items[index]?.translation || '').trim(),
      pronunciation: String(items[index]?.pronunciation || '').trim(),
    }));

    const voices = await synthesizeSegments({
      segments: practiced,
      language: targetLanguage,
      gender: user.voice_gender,
      userId: user.id,
    });
    practiced.forEach((segment, index) => { segment.audio_url = voices[index]; });

    item = await models.LearnItem.create({
      user_id: user.id,
      source_type: audio ? 'audio' : 'text',
      source_text: sourceText,
      audio_url: audioUrl,
      target_language_id: targetLanguage.id,
      segments: practiced,
    });
  } catch (error) {
    const files = [audioUrl, ...practiced.map(segment => segment.audio_url)].filter(Boolean);
    await Promise.all(files.map(url => storageService.deleteFile(url).catch(() => false)));
    throw error;
  }
  logger.info(`🎓 Aprender: usuario ${user.id} -> ${targetLanguage.code} (${practiced.length} frases)`);
  return serialize(item, targetLanguage);
};

/**
 * Historial del usuario, de lo más nuevo a lo más viejo
 * @param {number} userId
 * @param {number} [beforeId] - Para seguir cargando
 */
const list = async (userId, beforeId) => {
  const where = { user_id: userId };
  if (beforeId) where.id = { [Op.lt]: beforeId };
  const [items, languages] = await Promise.all([
    models.LearnItem.findAll({ where, order: [['id', 'DESC']], limit: HISTORY_PAGE }),
    models.Language.findAll({ attributes: ['id', 'code'] }),
  ]);
  const byId = new Map(languages.map(language => [language.id, language]));
  return items.map(item => serialize(item, byId.get(item.target_language_id)));
};

/** Borra una práctica propia y sus audios */
const remove = async (userId, id) => {
  const item = await models.LearnItem.findOne({ where: { id, user_id: userId } });
  if (!item) throw new PracticeError('not_found', 404);
  const files = [item.audio_url, ...(item.segments || []).map(segment => segment.audio_url)].filter(Boolean);
  await item.destroy();
  await Promise.all(files.map(url => storageService.deleteFile(url).catch(() => false)));
};

module.exports = { create, list, remove, splitSentences, buildLearnPrompt, MAX_TEXT_LENGTH };
