/**
 * @file Rutas de la sala "Aprender"
 * @description
 *  GET    /api/learn          historial propio (?before=<id> para seguir cargando)
 *  POST   /api/learn          nueva práctica: multipart con "audio" o JSON con "text"; "language" = idioma que aprende
 *  DELETE /api/learn/:id      borrar una práctica propia
 * Montadas con authMiddleware.verifyToken (ver index.js). Cada práctica es privada del usuario.
 */
const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { body, param, query, validationResult } = require('express-validator');
const logger = require('../utils/logger');
const { models } = require('../models');
const learnService = require('../services/learnService');
const { PracticeError } = require('../services/practiceService');

const router = express.Router();

// Una grabación de práctica: hasta 10 MB (unos minutos de voz)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Cada práctica usa transcripción, traducción y voz de Mistral: un tope por usuario
const learnLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => `learn:${req.userId}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many', message: 'too_many' },
});

const validate = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ error: 'Validation Error', details: errors.array() });
  return false;
};

const handleError = (res, next, error, what) => {
  if (error instanceof PracticeError) return res.status(error.status).json({ error: error.code, message: error.code });
  if (error.response || error.isAxiosError || /Mistral/.test(error.message)) {
    logger.warn(`⚠️ Aprender no disponible (${what}): ${error.message}`);
    return res.status(502).json({ error: 'practice_unavailable', message: 'practice_unavailable' });
  }
  if (/Tipo MIME no permitido/.test(error.message)) return res.status(400).json({ error: 'invalid_audio', message: 'invalid_audio' });
  logger.error(`❌ Error en Aprender (${what}): ${error.message}`);
  return next(error);
};

router.get('/', [query('before').optional().isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    res.json({ success: true, items: await learnService.list(req.userId, req.query.before) });
  } catch (error) {
    handleError(res, next, error, 'historial');
  }
});

router.post(
  '/',
  learnLimiter,
  upload.single('audio'),
  [
    body('language').isString().isLength({ min: 2, max: 10 }),
    body('text').optional().isString().isLength({ max: learnService.MAX_TEXT_LENGTH }),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      if (!req.file && !String(req.body.text || '').trim()) {
        return res.status(400).json({ error: 'empty', message: 'empty' });
      }
      const user = await models.User.findByPk(req.userId);
      const item = await learnService.create({
        user,
        languageCode: req.body.language,
        text: req.body.text,
        audio: req.file || null,
      });
      res.status(201).json({ success: true, item });
    } catch (error) {
      handleError(res, next, error, 'nueva práctica');
    }
  }
);

router.delete('/:id', [param('id').isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    await learnService.remove(req.userId, req.params.id);
    res.json({ success: true });
  } catch (error) {
    handleError(res, next, error, 'borrar');
  }
});

module.exports = router;
