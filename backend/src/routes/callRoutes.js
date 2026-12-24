/**
 * @file Rutas de Videollamadas
 * @description
 *  POST  /api/rooms              crea (o reutiliza) la sala de una conversación y avisa a los demás
 *  POST  /api/rooms/:id/decline  rechazar la llamada que está sonando
 *  POST  /api/rooms/:id/cancel   quien llama cortó (corta el timbre en todos lados)
 *  POST  /api/livekit/token      token de acceso a una sala (solo integrantes de la conversación)
 *  PATCH /api/user/preferences   idioma de los subtítulos (es/en/fr/it/de/zh)
 * Las tres se montan con authMiddleware.verifyToken (ver index.js).
 */

const express = require('express');
const { body, param, validationResult } = require('express-validator');
const config = require('../config');
const logger = require('../utils/logger');
const { models } = require('../models');
const livekitService = require('../services/livekitService');
const callRingService = require('../services/callRingService');
const blockService = require('../services/blockService');

const validate = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ error: 'Validation Error', details: errors.array() });
  return false;
};

const requireLivekit = (req, res, next) => {
  if (!livekitService.isConfigured()) {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Las videollamadas no están configuradas en el servidor',
    });
  }
  next();
};

const notMember = (res) => res.status(403).json({
  error: 'Forbidden',
  message: 'No eres integrante de esta conversación',
});

// Chat privado con alguien bloqueado (en cualquier dirección): no se llama ni se entra a la llamada.
// Responde y devuelve true si hay bloqueo.
const rejectIfBlocked = async (res, conversationId, userId) => {
  try {
    await blockService.assertCanContact(conversationId, userId);
    return false;
  } catch (error) {
    if (!(error instanceof blockService.ModerationError)) throw error;
    res.status(error.status).json({ error: error.code, message: blockService.BLOCK_MESSAGES[error.code] });
    return true;
  }
};

// ---------------------------------------------------------------------------
// POST /api/rooms
// ---------------------------------------------------------------------------
const roomsRouter = express.Router();

/**
 * @route POST /api/rooms
 * @description Crea la sala de la conversación (si no existía), despacha el agente de subtítulos
 * y avisa a los demás integrantes que hay una videollamada (Socket.io y push).
 * Body: conversationId, record (opcional: grabar, solo si hay almacenamiento configurado),
 * notify (opcional, por defecto true: avisar a los demás)
 */
roomsRouter.post(
  '/',
  requireLivekit,
  [
    body('conversationId').isInt({ min: 1 }).toInt(),
    body('record').optional().isBoolean().toBoolean(),
    // false al sumarse a una llamada en curso: no vuelve a sonarle a nadie
    body('notify').optional().isBoolean().toBoolean(),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const { conversationId, record = false, notify = true } = req.body;

      if (!(await models.UserConversation.isMember(req.userId, conversationId))) return notMember(res);

      if (await rejectIfBlocked(res, conversationId, req.userId)) return;

      if (record && !livekitService.isRecordingConfigured()) {
        return res.status(400).json({
          error: 'Bad Request',
          message: 'La grabación no está configurada en el servidor',
        });
      }

      const roomName = livekitService.roomNameFor(conversationId);
      const room = await livekitService.ensureRoom(roomName, { record });

      // Avisar a los demás: en la app (si está abierta) y por push (si no)
      const [conversation, members] = await Promise.all([
        models.Conversation.findByPk(conversationId, { attributes: ['id', 'type', 'name'] }),
        models.UserConversation.findAll({
          where: { conversation_id: conversationId, left_at: null },
          attributes: ['user_id'],
        }),
      ]);
      const caller = req.user;
      const recipientIds = members.map(m => m.user_id).filter(id => Number(id) !== Number(req.userId));
      const io = req.app.get('io');
      const invite = {
        conversationId,
        roomName,
        conversationType: conversation?.type,
        conversationName: conversation?.name || null,
        caller: {
          id: caller.id,
          username: caller.username,
          first_name: caller.first_name,
          last_name: caller.last_name,
          avatar_url: caller.avatar_url,
        },
      };
      // Suena en la app (si está abierta) y por push (si no), hasta que atiendan, rechacen o corte
      if (notify && conversation) {
        callRingService.startRinging({ io, caller, conversation, recipientIds, invite });
      }

      logger.info(`📹 Videollamada en ${roomName} iniciada por el usuario ${req.userId}`);
      res.status(201).json({ success: true, ...room });
    } catch (error) {
      logger.error(`❌ Error al crear la sala de videollamada: ${error.message}`);
      next(error);
    }
  }
);

/**
 * @route POST /api/rooms/:conversationId/decline
 * @description Rechaza la llamada que le está sonando: deja de sonar en todos sus dispositivos
 * y quien llama se entera
 */
roomsRouter.post(
  '/:conversationId/decline',
  [param('conversationId').isInt({ min: 1 }).toInt()],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const { conversationId } = req.params;
      if (!(await models.UserConversation.isMember(req.userId, conversationId))) return notMember(res);
      const declined = callRingService.declined(req.app.get('io'), conversationId, req.user);
      res.json({ success: true, declined });
    } catch (error) {
      logger.error(`❌ Error al rechazar la videollamada: ${error.message}`);
      next(error);
    }
  }
);

/**
 * @route POST /api/rooms/:conversationId/cancel
 * @description Quien llama cortó o salió de la pantalla: si todavía sonaba, se corta el timbre
 * en todos lados y queda el aviso de llamada perdida. Si no era quien llama, no hace nada.
 */
roomsRouter.post(
  '/:conversationId/cancel',
  [param('conversationId').isInt({ min: 1 }).toInt()],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const cancelled = callRingService.cancelled(req.app.get('io'), req.params.conversationId, req.userId);
      res.json({ success: true, cancelled });
    } catch (error) {
      logger.error(`❌ Error al cortar la videollamada: ${error.message}`);
      next(error);
    }
  }
);

// ---------------------------------------------------------------------------
// POST /api/livekit/token
// ---------------------------------------------------------------------------
const livekitRouter = express.Router();

/**
 * @route POST /api/livekit/token
 * @description Token para entrar a una sala. Solo para integrantes de la conversación de la sala.
 * Body: roomName ("conv-<id>")
 */
livekitRouter.post(
  '/token',
  requireLivekit,
  [body('roomName').isString().notEmpty()],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const { roomName } = req.body;

      const conversationId = livekitService.conversationIdFromRoom(roomName);
      if (!conversationId) {
        return res.status(400).json({ error: 'Bad Request', message: 'Sala no válida' });
      }
      if (!(await models.UserConversation.isMember(req.userId, conversationId))) return notMember(res);
      // Sin esto, alguien bloqueado podría sumarse a una llamada ya en curso pidiendo el token directo
      if (await rejectIfBlocked(res, conversationId, req.userId)) return;

      const user = await models.User.findByPk(req.userId, {
        attributes: ['id', 'username', 'first_name', 'last_name', 'avatar_url', 'subtitle_language'],
        include: [{ model: models.Language, as: 'preferredLanguage', attributes: ['code'] }],
      });

      const token = await livekitService.createAccessToken(user, roomName);

      // Entra a la llamada: deja de sonarle en sus otros dispositivos (recién con el token
      // firmado; si la firma falla, el timbre sigue sonando)
      callRingService.answered(req.app.get('io'), conversationId, req.userId);

      res.json({
        success: true,
        url: config.livekit.url,
        token,
        identity: `user-${user.id}`,
        subtitleLanguage: livekitService.subtitleLanguageOf(user),
      });
    } catch (error) {
      logger.error(`❌ Error al generar el token de videollamada: ${error.message}`);
      next(error);
    }
  }
);

// ---------------------------------------------------------------------------
// PATCH /api/user/preferences
// ---------------------------------------------------------------------------
const userRouter = express.Router();

/**
 * @route PATCH /api/user/preferences
 * @description Idioma de los subtítulos de las videollamadas. Body: subtitle_language
 */
userRouter.patch(
  '/preferences',
  [body('subtitle_language').isIn(livekitService.SUBTITLE_LANGUAGES)],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      await models.User.update(
        { subtitle_language: req.body.subtitle_language },
        { where: { id: req.userId } }
      );
      res.json({ success: true, subtitle_language: req.body.subtitle_language });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = { roomsRouter, livekitRouter, userRouter };
