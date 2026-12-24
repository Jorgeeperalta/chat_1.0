/**
 * @file Rutas de encuestas en grupos (groupId = id de la conversación de tipo 'group')
 * @description
 *  POST   /api/groups/:groupId/polls                       crear { question, options[], anonymous, closes_at }
 *  GET    /api/groups/:groupId/polls/:pollId               detalle en el idioma del usuario, totales y su voto
 *  POST   /api/groups/:groupId/polls/:pollId/vote          votar { optionId } (409 si ya votó, 410 si cerró)
 *  POST   /api/groups/:groupId/polls/:pollId/close         cerrar (autor o admin del grupo)
 *  DELETE /api/groups/:groupId/polls/:pollId               borrar (autor o admin, solo sin votos)
 *  GET    /api/groups/:groupId/polls/:pollId/voters?optionId=   votantes (403 en las anónimas)
 * Montadas con authMiddleware.verifyToken (ver index.js); la membresía la controla pollService.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param, query, validationResult } = require('express-validator');
const logger = require('../utils/logger');
const { models } = require('../models');
const pollService = require('../services/pollService');

const router = express.Router();
const { PollError } = pollService;

// Crear encuestas tiene un costo (traducción): un freno contra abusos
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyGenerator: (req) => `poll:${req.userId}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many', message: 'too_many' },
});

const ids = [
  param('groupId').isInt({ min: 1 }).toInt(),
  param('pollId').optional().isInt({ min: 1 }).toInt(),
];

const validate = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ error: 'Validation Error', details: errors.array() });
  return false;
};

const handle = (what, action) => async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const user = await models.User.findByPk(req.userId);
    await action(req, res, user);
  } catch (error) {
    if (error instanceof PollError) return res.status(error.status).json({ error: error.code, message: error.code });
    logger.error(`❌ Error en encuestas (${what}): ${error.message}`);
    return next(error);
  }
};

router.post(
  '/:groupId/polls',
  createLimiter,
  [
    ...ids,
    body('question').isString(),
    body('options').isArray(),
    body('anonymous').optional().isBoolean().toBoolean(),
    body('closes_at').optional({ nullable: true }),
  ],
  handle('crear', async (req, res, user) => {
    const result = await pollService.create({
      io: req.app.get('io'),
      user,
      conversationId: req.params.groupId,
      question: req.body.question,
      options: req.body.options,
      anonymous: req.body.anonymous ?? true,
      closesAt: req.body.closes_at,
    });
    res.status(201).json({ success: true, ...result });
  })
);

router.get('/:groupId/polls/:pollId', ids, handle('detalle', async (req, res, user) => {
  const poll = await pollService.getDetail({ user, conversationId: req.params.groupId, pollId: req.params.pollId });
  res.json({ success: true, poll });
}));

router.post('/:groupId/polls/:pollId/vote', [...ids, body('optionId').isInt({ min: 1 }).toInt()], handle('votar', async (req, res, user) => {
  const poll = await pollService.vote({
    io: req.app.get('io'),
    user,
    conversationId: req.params.groupId,
    pollId: req.params.pollId,
    optionId: req.body.optionId,
  });
  res.json({ success: true, poll });
}));

router.post('/:groupId/polls/:pollId/close', ids, handle('cerrar', async (req, res, user) => {
  const poll = await pollService.close({ io: req.app.get('io'), user, conversationId: req.params.groupId, pollId: req.params.pollId });
  res.json({ success: true, poll });
}));

router.delete('/:groupId/polls/:pollId', ids, handle('borrar', async (req, res, user) => {
  await pollService.remove({ io: req.app.get('io'), user, conversationId: req.params.groupId, pollId: req.params.pollId });
  res.json({ success: true });
}));

router.get(
  '/:groupId/polls/:pollId/voters',
  [...ids, query('optionId').isInt({ min: 1 }).toInt()],
  handle('votantes', async (req, res, user) => {
    const voters = await pollService.voters({
      user,
      conversationId: req.params.groupId,
      pollId: req.params.pollId,
      optionId: req.query.optionId,
    });
    res.json({ success: true, voters });
  })
);

module.exports = router;
