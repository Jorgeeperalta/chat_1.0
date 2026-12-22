/**
 * @file Rutas de Invitaciones (/api/invitations)
 * @description Lo que usa quien recibe el correo de invitación:
 *  POST /verify  (público)  ¿el enlace sirve? De qué organización es y si ese correo ya tiene cuenta
 *  POST /accept  (con sesión) la cuenta (con el mismo correo) pasa a la organización
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const authMiddleware = require('../middleware/authMiddleware');
const { models, sequelize } = require('../models');
const organizationService = require('../services/organizationService');

const router = express.Router();

const invitationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too Many Requests', message: 'Demasiados intentos. Espera unos minutos y vuelve a probar.' },
});

router.use(invitationLimiter);

router.post('/verify', [body('token').isString()], async (req, res, next) => {
  try {
    const invitation = await organizationService.findValidInvitation(req.body.token);
    if (!invitation) return res.json({ success: true, valid: false });
    const accountExists = (await models.User.count({
      where: sequelize.where(sequelize.fn('lower', sequelize.col('email')), invitation.email),
    })) > 0;
    res.json({
      success: true,
      valid: true,
      organization: invitation.organization.name,
      email: invitation.email,
      role: invitation.role,
      accountExists,
    });
  } catch (error) {
    next(error);
  }
});

const ERRORS = {
  invalid_invitation: [400, 'La invitación no es válida, ya se usó o venció'],
  email_mismatch: [403, 'Esta invitación es para otro correo: inicia sesión con la cuenta invitada'],
  other_organization: [409, 'Tu cuenta ya pertenece a otra organización'],
};

router.post('/accept', authMiddleware.verifyToken, [body('token').isString().notEmpty()], async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: 'Validation Error', details: errors.array() });
    const user = await models.User.findByPk(req.userId);
    const result = await organizationService.acceptInvitation(req.body.token, user);
    if (!result.ok) {
      const [status, message] = ERRORS[result.error] || [400, 'No se pudo aceptar la invitación'];
      return res.status(status).json({ error: result.error, message });
    }
    res.json({
      success: true,
      organization: { id: result.organization.id, name: result.organization.name },
      user: { id: user.id, role: user.role, organization_id: user.organization_id },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
