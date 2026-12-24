/**
 * @file Rutas de Autenticación
 * @description Rutas para registro, login, logout y recuperación de contraseña
 * @author Arquitecto de Software Senior
 */

const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const bcrypt = require('bcryptjs');
const config = require('../config');
const logger = require('../utils/logger');
const { pickFields } = require('../utils/pickFields');
const { models } = require('../models');
const { generateToken, generateRefreshToken } = require('../middleware/authMiddleware');
const uploadsAuth = require('../middleware/uploadsAuth');
const authMiddleware = require('../middleware/authMiddleware');
const rateLimit = require('express-rate-limit');
const passwordResetService = require('../services/passwordResetService');
const organizationService = require('../services/organizationService');

/**
 * @route POST /api/auth/register
 * @description Registra un nuevo usuario
 * @access Público
 */
router.post(
  '/register',
  [
    body('username')
      .trim()
      .notEmpty().withMessage('El nombre de usuario es obligatorio')
      .isLength({ min: 3, max: 50 }).withMessage('El nombre de usuario debe tener entre 3 y 50 caracteres')
      .matches(/^[a-zA-Z0-9_-]+$/).withMessage('El nombre de usuario solo puede contener letras, números, guiones y guiones bajos'),
    body('email')
      .trim()
      .notEmpty().withMessage('El correo electrónico es obligatorio')
      .isEmail().withMessage('El correo electrónico no es válido'),
    body('password')
      .notEmpty().withMessage('La contraseña es obligatoria')
      .isLength({ min: 8 }).withMessage('La contraseña debe tener al menos 8 caracteres'),
    body('first_name')
      .optional()
      .trim()
      .isLength({ max: 100 }).withMessage('El nombre debe tener máximo 100 caracteres'),
    body('last_name')
      .optional()
      .trim()
      .isLength({ max: 100 }).withMessage('El apellido debe tener máximo 100 caracteres'),
    body('native_language_id')
      .isInt().withMessage('El idioma nativo es obligatorio')
      .custom(async (value) => {
        const language = await models.Language.findByPk(value);
        if (!language) {
          throw new Error('Idioma no válido');
        }
        return true;
      }),
    body('preferred_language_id')
      .optional()
      .isInt()
      .custom(async (value) => {
        if (value) {
          const language = await models.Language.findByPk(value);
          if (!language) {
            throw new Error('Idioma preferido no válido');
          }
        }
        return true;
      }),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          error: 'Validation Error',
          details: errors.array(),
        });
      }

      const {
        username,
        email,
        password,
        first_name,
        last_name,
        native_language_id,
        preferred_language_id,
      } = req.body;

      // Verificar si el usuario ya existe
      const existingUserByEmail = await models.User.findByEmail(email);
      if (existingUserByEmail) {
        return res.status(400).json({
          error: 'Conflict',
          message: 'El correo electrónico ya está en uso',
        });
      }

      const existingUserByUsername = await models.User.findByUsername(username);
      if (existingUserByUsername) {
        return res.status(400).json({
          error: 'Conflict',
          message: 'El nombre de usuario ya está en uso',
        });
      }

      // Crear el usuario
      const user = await models.User.create({
        username,
        email,
        password_hash: password,
        first_name: first_name || null,
        last_name: last_name || null,
        // Un solo idioma: el que elige al registrarse es en el que escribe y al que se le traduce
        native_language_id: preferred_language_id || native_language_id,
        preferred_language_id: preferred_language_id || native_language_id,
      });

      // Crear preferencias por defecto
      await models.UserPreference.create({ user_id: user.id });

      // Generar tokens
      const accessToken = generateToken({ userId: user.id });
      const refreshToken = generateRefreshToken({ userId: user.id });
      uploadsAuth.issueMediaCookie(req, res, user.id);

      logger.info(`👤 Nuevo usuario registrado: ${username} (ID: ${user.id})`);

      // Vino por una invitación: si el correo coincide, entra directo a la organización
      if (req.body.invitation_token) {
        const result = await organizationService.acceptInvitation(req.body.invitation_token, user);
        if (!result.ok) logger.warn(`⚠️ Registro ${user.id}: no se aplicó la invitación (${result.error})`);
      }

      res.status(201).json({
        success: true,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          first_name: user.first_name,
          last_name: user.last_name,
          avatar_url: user.avatar_url,
          native_language_id: user.native_language_id,
          preferred_language_id: user.preferred_language_id,
          voice_gender: user.voice_gender,
          account_type: user.account_type,
          subtitle_language: user.subtitle_language,
          role: user.role,
          organization_id: user.organization_id,
          plan_id: user.plan_id,
          status: user.status,
          created_at: user.created_at,
        },
        tokens: {
          accessToken,
          refreshToken,
          expiresIn: config.jwt.expiresIn,
          refreshExpiresIn: config.jwt.refreshExpiresIn,
        },
      });
    } catch (error) {
      logger.error(`❌ Error en registro: ${error.message}`);
      next(error);
    }
  }
);

/**
 * @route POST /api/auth/login
 * @description Inicia sesión
 * @access Público
 */
router.post(
  '/login',
  [
    body('email')
      .optional({ checkFalsy: true })
      .trim()
      .isEmail().withMessage('Correo electrónico no válido'),
    body('username')
      .optional({ checkFalsy: true })
      .trim()
      .isLength({ min: 3, max: 255 }).withMessage('Usuario no válido'),
    body().custom((_, { req }) => {
      if (!req.body.email && !req.body.username) {
        throw new Error('El usuario o correo electrónico es obligatorio');
      }
      return true;
    }),
    body('password').notEmpty().withMessage('La contraseña es obligatoria'),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          error: 'Validation Error',
          details: errors.array(),
        });
      }

      const { email, username, password } = req.body;
      const identifier = email || username;

      // Buscar usuario
      const user = identifier.includes('@')
        ? await models.User.findByEmail(identifier)
        : await models.User.findByUsername(identifier);

      if (!user) {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Credenciales inválidas',
        });
      }

      // Verificar contraseña
      const isPasswordValid = await user.verifyPassword(password);

      if (!isPasswordValid) {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Credenciales inválidas',
        });
      }

      // Verificar si el usuario está activo
      if (!user.is_active) {
        return res.status(403).json({
          error: 'Forbidden',
          message: 'Cuenta desactivada',
        });
      }

      // Suspendida por moderación: no entra hasta la fecha indicada
      const until = authMiddleware.suspendedUntil(user);
      if (until) return authMiddleware.suspendedResponse(res, until);

      // Actualizar estado a online
      await user.update({ status: 'online', last_seen_at: new Date() });

      // Generar tokens
      const accessToken = generateToken({ userId: user.id });
      const refreshToken = generateRefreshToken({ userId: user.id });
      uploadsAuth.issueMediaCookie(req, res, user.id);

      logger.info(`🔐 Usuario ${user.username} inició sesión (ID: ${user.id})`);

      res.json({
        success: true,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          first_name: user.first_name,
          last_name: user.last_name,
          avatar_url: user.avatar_url,
          native_language_id: user.native_language_id,
          preferred_language_id: user.preferred_language_id,
          voice_gender: user.voice_gender,
          account_type: user.account_type,
          subtitle_language: user.subtitle_language,
          role: user.role,
          organization_id: user.organization_id,
          plan_id: user.plan_id,
          status: 'online',
        },
        tokens: {
          accessToken,
          refreshToken,
          expiresIn: config.jwt.expiresIn,
          refreshExpiresIn: config.jwt.refreshExpiresIn,
        },
      });
    } catch (error) {
      logger.error(`❌ Error en login: ${error.message}`);
      next(error);
    }
  }
);

/**
 * @route POST /api/auth/logout
 * @description Cierra la sesión
 * @access Privado
 */
router.post('/logout', authMiddleware.verifyToken, async (req, res, next) => {
  try {
    // Actualizar estado a offline
    await models.User.update(
      { status: 'offline', last_seen_at: new Date() },
      { where: { id: req.userId } }
    );

    // Expirar sesiones
    await models.UserSession.expireUserSessions(req.userId);
    // Sin sesión, tampoco acceso a fotos y audios
    uploadsAuth.clearMediaCookie(req, res);

    logger.info(`🔚 Usuario ${req.user.username} cerró sesión (ID: ${req.userId})`);

    res.json({
      success: true,
      message: 'Sesión cerrada correctamente',
    });
  } catch (error) {
    logger.error(`❌ Error en logout: ${error.message}`);
    next(error);
  }
});

/**
 * @route POST /api/auth/refresh
 * @description Refresca el token de acceso
 * @access Público
 */
router.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Refresh token es obligatorio',
      });
    }

    try {
      const tokens = await authMiddleware.refreshTokens(refreshToken);

      res.json({
        success: true,
        tokens,
      });
    } catch (error) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Refresh token inválido o expirado',
      });
    }
  } catch (error) {
    logger.error(`❌ Error al refrescar token: ${error.message}`);
    next(error);
  }
});

/**
 * @route POST /api/auth/verify-email
 * @description Verifica el correo electrónico (placeholder para implementación futura)
 * @access Público
 */
router.post('/verify-email', async (req, res) => {
  // Implementación para verificación de email
  res.json({
    success: true,
    message: 'Verificación de email no implementada aún',
  });
});

// Recuperar contraseña: límite de intentos por IP (además del límite general de la API).
// Holgado: en una escuela todos salen a internet con la misma IP. Por cuenta, además,
// no se manda más de un correo por minuto (passwordResetService).
const passwordResetLimit = (max) => rateLimit({
  windowMs: 15 * 60 * 1000,
  max,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too Many Requests', message: 'Demasiados intentos. Espera unos minutos y vuelve a probar.' },
});
const forgotPasswordLimiter = passwordResetLimit(20);
const resetPasswordLimiter = passwordResetLimit(50);

/**
 * @route POST /api/auth/forgot-password
 * @description Envía por correo un enlace para restablecer la contraseña.
 * Responde siempre lo mismo, exista o no la cuenta (no revela qué correos están registrados).
 * @access Público
 */
router.post(
  '/forgot-password',
  forgotPasswordLimiter,
  [
    body('email').trim().notEmpty().isEmail().withMessage('El correo electrónico no es válido'),
  ],
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Validation Error', details: errors.array() });
    }

    // En segundo plano: si se esperara el envío, el tiempo de respuesta delataría si la cuenta existe
    setImmediate(() => {
      passwordResetService.requestReset(req.body.email, req.ip).catch(error =>
        logger.error(`❌ Error al enviar el enlace para restablecer la contraseña: ${error.message}`));
    });

    res.json({
      success: true,
      message: 'Si el correo está registrado, recibirás un enlace para restablecer tu contraseña',
    });
  }
);

/**
 * @route POST /api/auth/reset-password/verify
 * @description ¿El enlace sigue sirviendo? (para mostrar el formulario o avisar que venció)
 * @access Público
 */
router.post(
  '/reset-password/verify',
  resetPasswordLimiter,
  async (req, res, next) => {
    try {
      const record = await passwordResetService.findValidToken(req.body?.token);
      res.json({ success: true, valid: Boolean(record) });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route POST /api/auth/reset-password
 * @description Guarda la nueva contraseña con el token del enlace. El enlace deja de servir y se
 * cierran las sesiones abiertas de la cuenta.
 * @access Público
 */
router.post(
  '/reset-password',
  resetPasswordLimiter,
  [
    body('token').isString().notEmpty(),
    body('password')
      .isString()
      .isLength({ min: 8, max: 128 }).withMessage('La contraseña debe tener al menos 8 caracteres'),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: 'Validation Error', details: errors.array() });
      }

      const changed = await passwordResetService.resetPassword(req.body.token, req.body.password);
      if (!changed) {
        return res.status(400).json({
          error: 'InvalidToken',
          message: 'El enlace no es válido o ya venció. Pide uno nuevo.',
        });
      }

      res.json({ success: true, message: 'Contraseña actualizada' });
    } catch (error) {
      logger.error(`❌ Error al restablecer la contraseña: ${error.message}`);
      next(error);
    }
  }
);

/**
 * @route GET /api/auth/me
 * @description Obtiene los datos del usuario autenticado
 * @access Privado
 */
router.get('/me', authMiddleware.verifyToken, async (req, res, next) => {
  try {
    const user = await models.User.findByPk(req.userId, {
      attributes: { exclude: ['password_hash'] },
      include: [
        {
          model: models.Language,
          as: 'nativeLanguage',
          attributes: ['id', 'code', 'name', 'native_name'],
        },
        {
          model: models.Language,
          as: 'preferredLanguage',
          attributes: ['id', 'code', 'name', 'native_name'],
        },
        {
          model: models.UserPreference,
          as: 'preferences',
        },
      ],
    });

    res.json({
      success: true,
      user,
    });
  } catch (error) {
    logger.error(`❌ Error al obtener datos del usuario: ${error.message}`);
    next(error);
  }
});

/**
 * @route PATCH /api/auth/me
 * @description Actualiza los datos del usuario autenticado
 * @access Privado
 */
router.patch(
  '/me',
  authMiddleware.verifyToken,
  [
    body('first_name').optional().trim().isLength({ max: 100 }),
    body('last_name').optional().trim().isLength({ max: 100 }),
    body('bio').optional().isLength({ max: 500 }),
    body('preferred_language_id').optional().isInt(),
    body('native_language_id').optional().isInt(),
    // null = la voz que haya en cada idioma
    body('voice_gender').optional({ values: 'null' }).isIn(['female', 'male']),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          error: 'Validation Error',
          details: errors.array(),
        });
      }

      // Solo estos campos: antes se guardaba todo lo que llegaba (email, is_active, ...)
      const updates = pickFields(req.body, ['first_name', 'last_name', 'bio', 'voice_gender']);

      // Un solo idioma por usuario: llegue el preferido o el nativo, se guarda en las dos
      // columnas. Si quedaban distintas, la traducción salía cruzada o fallaba.
      const languageId = req.body.preferred_language_id || req.body.native_language_id;
      if (languageId) {
        const language = await models.Language.findByPk(languageId);
        if (!language) {
          return res.status(400).json({
            error: 'Bad Request',
            message: 'Idioma no válido',
          });
        }
        updates.native_language_id = language.id;
        updates.preferred_language_id = language.id;
      }

      // Actualizar usuario
      const user = await models.User.findByPk(req.userId);
      await user.update(updates);

      // Obtener usuario actualizado
      const updatedUser = await models.User.findByPk(req.userId, {
        attributes: { exclude: ['password_hash'] },
        include: [
          {
            model: models.Language,
            as: 'nativeLanguage',
            attributes: ['id', 'code', 'name', 'native_name'],
          },
          {
            model: models.Language,
            as: 'preferredLanguage',
            attributes: ['id', 'code', 'name', 'native_name'],
          },
        ],
      });

      res.json({
        success: true,
        user: updatedUser,
      });
    } catch (error) {
      logger.error(`❌ Error al actualizar usuario: ${error.message}`);
      next(error);
    }
  }
);

/**
 * @route PATCH /api/auth/change-password
 * @description Cambia la contraseña del usuario autenticado
 * @access Privado
 */
router.patch(
  '/change-password',
  authMiddleware.verifyToken,
  [
    body('current_password').notEmpty().withMessage('La contraseña actual es obligatoria'),
    body('new_password').notEmpty().isLength({ min: 8 }).withMessage('La nueva contraseña debe tener al menos 8 caracteres'),
  ],
  async (req, res, next) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({
          error: 'Validation Error',
          details: errors.array(),
        });
      }

      const { current_password, new_password } = req.body;

      // Verificar contraseña actual
      const user = await models.User.findByPk(req.userId);
      const isPasswordValid = await user.verifyPassword(current_password);

      if (!isPasswordValid) {
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'La contraseña actual no es correcta',
        });
      }

      // Actualizar contraseña y cerrar las demás sesiones: los tokens emitidos antes de este
      // momento dejan de valer (issuedBeforePasswordChange), igual que al recuperarla por correo
      await user.update({ password_hash: new_password, password_changed_at: new Date() });

      // Este dispositivo sigue conectado con tokens nuevos
      res.json({
        success: true,
        message: 'Contraseña cambiada correctamente',
        tokens: {
          accessToken: generateToken({ userId: user.id }),
          refreshToken: generateRefreshToken({ userId: user.id }),
          expiresIn: config.jwt.expiresIn,
          refreshExpiresIn: config.jwt.refreshExpiresIn,
        },
      });
    } catch (error) {
      logger.error(`❌ Error al cambiar contraseña: ${error.message}`);
      next(error);
    }
  }
);

module.exports = router;
