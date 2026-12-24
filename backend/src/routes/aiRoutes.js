/**
 * @file Rutas del asistente de IA (tutor de idiomas y ayuda de la app)
 * @description
 *  GET    /api/ai/messages     historial visible y uso del día (?before=<id> para cargar anteriores)
 *  POST   /api/ai/messages     { content, learning? } -> mensaje del usuario + respuesta + uso del día
 *  DELETE /api/ai/messages     vaciar la conversación
 * Montadas con authMiddleware.verifyToken (ver index.js). Cada conversación es privada del usuario.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, query, validationResult } = require('express-validator');
const logger = require('../utils/logger');
const { models } = require('../models');
const aiAssistantService = require('../services/aiAssistantService');

const router = express.Router();
const { AiError } = aiAssistantService;

// Freno contra ráfagas (doble envío, scripts); el límite real es el diario del servicio
const burstLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) => `ai:${req.userId}`,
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
  if (error instanceof AiError) {
    return res.status(error.status).json({ error: error.code, message: error.code, ...error.extra });
  }
  if (error.response || error.isAxiosError || error.code === 'ECONNABORTED') {
    logger.warn(`⚠️ Asistente no disponible (${what}): ${error.message}`);
    return res.status(502).json({ error: 'ai_unavailable', message: 'ai_unavailable' });
  }
  logger.error(`❌ Error en el asistente (${what}): ${error.message}`);
  return next(error);
};

router.get('/messages', [query('before').optional().isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const [messages, usage] = await Promise.all([
      aiAssistantService.list(req.userId, req.query.before),
      aiAssistantService.getUsage(req.userId),
    ]);
    res.json({ success: true, messages, usage });
  } catch (error) {
    handleError(res, next, error, 'historial');
  }
});

router.post(
  '/messages',
  burstLimiter,
  [
    body('content').isString(),
    body('learning').optional({ nullable: true }).isString().isLength({ min: 2, max: 10 }),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const user = await models.User.findByPk(req.userId);
      const result = await aiAssistantService.send({
        user,
        content: req.body.content,
        learningLanguageCode: req.body.learning,
      });
      res.status(201).json({ success: true, ...result });
    } catch (error) {
      handleError(res, next, error, 'mensaje');
    }
  }
);

router.delete('/messages', async (req, res, next) => {
  try {
    await aiAssistantService.clear(req.userId);
    res.json({ success: true, usage: await aiAssistantService.getUsage(req.userId) });
  } catch (error) {
    handleError(res, next, error, 'vaciar');
  }
});

module.exports = router;
