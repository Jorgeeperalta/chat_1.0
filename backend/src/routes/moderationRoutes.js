/**
 * @file Rutas de moderación para los usuarios
 * @description
 *  POST   /api/reports            denunciar { type: 'message'|'user', message_id | user_id, reason, comment? }
 *  GET    /api/blocks             a quiénes bloqueé
 *  POST   /api/blocks             bloquear { user_id }
 *  DELETE /api/blocks/:userId     desbloquear
 * Montadas con authMiddleware.verifyToken (ver index.js). La moderación de las denuncias está
 * en el panel (/api/admin/reports).
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param, validationResult } = require('express-validator');
const logger = require('../utils/logger');
const { models } = require('../models');
const blockService = require('../services/blockService');
const reportService = require('../services/reportService');
const { REPORT_REASONS } = require('../models/Report');

const { ModerationError } = blockService;

const validate = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ error: 'Validation Error', details: errors.array() });
  return false;
};

const handle = (what, action) => async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    await action(req, res);
  } catch (error) {
    if (error instanceof ModerationError) return res.status(error.status).json({ error: error.code, message: error.code });
    logger.error(`❌ Error en moderación (${what}): ${error.message}`);
    return next(error);
  }
};

// ============================================
// Denuncias
// ============================================
const reportsRouter = express.Router();

const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => `report:${req.userId}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many', message: 'too_many' },
});

reportsRouter.post(
  '/',
  reportLimiter,
  [
    body('type').isIn(['message', 'user']),
    body('message_id').if(body('type').equals('message')).isInt({ min: 1 }).toInt(),
    body('user_id').if(body('type').equals('user')).isInt({ min: 1 }).toInt(),
    body('reason').isIn(REPORT_REASONS),
    body('comment').optional({ values: 'null' }).isString().isLength({ max: reportService.MAX_COMMENT_LENGTH }),
  ],
  handle('denunciar', async (req, res) => {
    const reporter = await models.User.findByPk(req.userId, { attributes: ['id'] });
    const report = await reportService.create({
      reporter,
      type: req.body.type,
      messageId: req.body.message_id,
      userId: req.body.user_id,
      reason: req.body.reason,
      comment: req.body.comment,
    });
    logger.info(`🚩 Denuncia ${report.id} (${req.body.type}, ${req.body.reason}) de ${req.userId}`);
    res.status(201).json({ success: true, report });
  })
);

// ============================================
// Bloqueos
// ============================================
const blocksRouter = express.Router();

blocksRouter.get('/', handle('listar bloqueos', async (req, res) => {
  res.json({ success: true, users: await blockService.list(req.userId) });
}));

blocksRouter.post('/', [body('user_id').isInt({ min: 1 }).toInt()], handle('bloquear', async (req, res) => {
  await blockService.block(req.userId, req.body.user_id);
  res.status(201).json({ success: true });
}));

blocksRouter.delete('/:userId', [param('userId').isInt({ min: 1 }).toInt()], handle('desbloquear', async (req, res) => {
  await blockService.unblock(req.userId, req.params.userId);
  res.json({ success: true });
}));

module.exports = { reportsRouter, blocksRouter };
