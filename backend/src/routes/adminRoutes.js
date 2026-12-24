/**
 * @file Rutas del Panel de Control (/api/admin)
 * @description Dos niveles de acceso:
 *  - superadmin: todo (usuarios, planes, organizaciones, auditoría).
 *  - org_admin: solo su organización (integrantes, invitaciones, su plan).
 * El servidor valida el alcance en cada pedido: ocultar pantallas en el panel no alcanza.
 * Nunca se devuelve el contenido de los mensajes, solo cantidades.
 */

const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const { Op } = require('sequelize');
const logger = require('../utils/logger');
const { models, sequelize } = require('../models');
const organizationService = require('../services/organizationService');
const reportService = require('../services/reportService');
const { ModerationError } = require('../services/blockService');
const { REPORT_ACTIONS } = require('../models/Report');

const router = express.Router();

// ---------------------------------------------------------------------------
// Acceso y utilidades
// ---------------------------------------------------------------------------

/** Solo superadmin y responsables de organización. Deja el alcance en req.scope */
const requirePanelAccess = (req, res, next) => {
  const { role, organization_id: organizationId } = req.user || {};
  if (role === 'superadmin') {
    req.scope = { superadmin: true, organizationId: null };
    return next();
  }
  if (role === 'org_admin' && organizationId) {
    req.scope = { superadmin: false, organizationId };
    return next();
  }
  return res.status(403).json({ error: 'Forbidden', message: 'No tenés acceso al panel de control' });
};

const superadminOnly = (req, res, next) => {
  if (req.scope?.superadmin) return next();
  return res.status(403).json({ error: 'Forbidden', message: 'Solo el super administrador puede hacer esto' });
};

const canManageOrganization = (req, organizationId) =>
  req.scope.superadmin || Number(req.scope.organizationId) === Number(organizationId);

const validate = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ error: 'Validation Error', details: errors.array() });
  return false;
};

const notFound = (res, what = 'Recurso') => res.status(404).json({ error: 'Not Found', message: `${what} no encontrado` });

const audit = (req, action, { organizationId = null, targetType = null, targetId = null, details = null } = {}) =>
  models.AdminAuditLog.create({
    admin_user_id: req.userId,
    organization_id: organizationId,
    action,
    target_type: targetType,
    target_id: targetId,
    details,
  }).catch(error => logger.warn(`⚠️ No se pudo registrar la auditoría (${action}): ${error.message}`));

const monthStart = () => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
};

// Datos de un usuario que muestra el panel (nunca la contraseña ni los mensajes)
const USER_ATTRIBUTES = [
  'id', 'username', 'email', 'first_name', 'last_name', 'avatar_url', 'role', 'status',
  'is_active', 'suspended_until', 'account_type', 'plan_id', 'organization_id', 'last_seen_at', 'created_at',
];

const PLAN_LIMIT_FIELDS = [
  'monthly_messages', 'monthly_text_chars', 'monthly_audio_minutes', 'monthly_ocr_pages',
  'monthly_storage_mb', 'monthly_call_minutes', 'monthly_caption_minutes',
];

/** Cantidad de mensajes y notas de voz enviados este mes, por usuario */
const monthlyActivity = async (userIds) => {
  if (!userIds.length) return new Map();
  const rows = await models.Message.findAll({
    attributes: [
      'sender_id',
      'message_type',
      [sequelize.fn('COUNT', sequelize.col('id')), 'count'],
    ],
    where: { sender_id: userIds, created_at: { [Op.gte]: monthStart() }, is_deleted: false },
    group: ['sender_id', 'message_type'],
    raw: true,
  });
  const activity = new Map(userIds.map(id => [Number(id), { messages: 0, voiceNotes: 0 }]));
  for (const row of rows) {
    const entry = activity.get(Number(row.sender_id));
    if (!entry) continue;
    if (row.message_type === 'audio') entry.voiceNotes += Number(row.count);
    entry.messages += Number(row.count);
  }
  return activity;
};

const serializePlan = (plan) => plan && ({
  id: plan.id,
  code: plan.code,
  name: plan.name,
  description: plan.description,
  price_monthly: Number(plan.price_monthly),
  currency: plan.currency,
  ...Object.fromEntries(PLAN_LIMIT_FIELDS.map(field => [field, plan[field]])),
  features: plan.features || [],
  is_default: plan.is_default,
  is_active: plan.is_active,
});

const serializeOrganization = async (organization) => {
  const usage = await organizationService.seatUsage(organization.id);
  return {
    id: organization.id,
    name: organization.name,
    status: organization.status,
    seats: organization.seats,
    seats_used: usage.used,
    members_count: usage.members,
    pending_invitations: usage.pending,
    plan: serializePlan(organization.plan),
    created_at: organization.created_at,
  };
};

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

router.use(requirePanelAccess);

/**
 * @route GET /api/admin/me
 * @description Quién entra al panel y con qué alcance
 */
router.get('/me', async (req, res, next) => {
  try {
    const { id, username, email, first_name: firstName, last_name: lastName, role } = req.user;
    let organization = null;
    if (!req.scope.superadmin) {
      const found = await models.Organization.findByPk(req.scope.organizationId, {
        include: [{ model: models.Plan, as: 'plan' }],
      });
      organization = found && await serializeOrganization(found);
    }
    res.json({ success: true, user: { id, username, email, first_name: firstName, last_name: lastName, role }, organization });
  } catch (error) {
    next(error);
  }
});

/**
 * @route GET /api/admin/summary
 * @description Números del Resumen (globales para el superadmin, de su organización para el responsable)
 */
router.get('/summary', async (req, res, next) => {
  try {
    const since = monthStart();
    const plans = await models.Plan.findAll();
    const defaultPlan = plans.find(plan => plan.is_default) || null;
    const planById = new Map(plans.map(plan => [plan.id, plan]));

    if (!req.scope.superadmin) {
      const organization = await models.Organization.findByPk(req.scope.organizationId, {
        include: [{ model: models.Plan, as: 'plan' }],
      });
      if (!organization) return notFound(res, 'Organización');
      const members = await models.User.findAll({ where: { organization_id: organization.id }, attributes: ['id', 'is_active'] });
      const activity = await monthlyActivity(members.map(member => member.id));
      const totals = [...activity.values()].reduce((acc, item) => ({
        messages: acc.messages + item.messages,
        voiceNotes: acc.voiceNotes + item.voiceNotes,
      }), { messages: 0, voiceNotes: 0 });
      return res.json({
        success: true,
        scope: 'organization',
        organization: await serializeOrganization(organization),
        members: { total: members.length, active: members.filter(member => member.is_active).length },
        month: totals,
      });
    }

    const [users, organizations, messagesThisMonth, voiceNotesThisMonth, newUsers] = await Promise.all([
      models.User.findAll({ attributes: ['id', 'is_active', 'plan_id', 'organization_id', 'role'], raw: true }),
      models.Organization.findAll({ include: [{ model: models.Plan, as: 'plan' }] }),
      models.Message.count({ where: { created_at: { [Op.gte]: since }, is_deleted: false } }),
      models.Message.count({ where: { created_at: { [Op.gte]: since }, is_deleted: false, message_type: 'audio' } }),
      models.User.count({ where: { created_at: { [Op.gte]: since } } }),
    ]);

    const activeOrganizations = new Map(organizations.filter(org => org.status === 'active').map(org => [org.id, org]));
    const byPlan = new Map(plans.map(plan => [plan.id, { plan_id: plan.id, code: plan.code, name: plan.name, users: 0, organizations: 0, revenue: 0 }]));
    let mrr = 0;

    // Usuarios individuales: su plan (o el por defecto). Los de una organización activa: el de ella.
    for (const user of users) {
      if (activeOrganizations.has(user.organization_id)) continue;
      const plan = planById.get(user.plan_id) || defaultPlan;
      if (!plan) continue;
      const entry = byPlan.get(plan.id);
      entry.users += 1;
      entry.revenue += Number(plan.price_monthly);
      mrr += Number(plan.price_monthly);
    }
    let seatsSold = 0;
    let seatsUsed = 0;
    for (const organization of activeOrganizations.values()) {
      const usage = await organizationService.seatUsage(organization.id);
      seatsSold += organization.seats;
      seatsUsed += usage.used;
      const entry = byPlan.get(organization.plan_id);
      if (!entry) continue;
      entry.users += usage.members;
      entry.organizations += 1;
      const revenue = organization.seats * Number(organization.plan?.price_monthly || 0);
      entry.revenue += revenue;
      mrr += revenue;
    }

    res.json({
      success: true,
      scope: 'global',
      users: {
        total: users.length,
        active: users.filter(user => user.is_active).length,
        newThisMonth: newUsers,
        orgAdmins: users.filter(user => user.role === 'org_admin').length,
      },
      organizations: { total: organizations.length, active: activeOrganizations.size, seatsSold, seatsUsed },
      projectedMRR: Math.round(mrr * 100) / 100,
      currency: 'USD',
      plans: [...byPlan.values()].map(entry => ({ ...entry, revenue: Math.round(entry.revenue * 100) / 100 })),
      month: { messages: messagesThisMonth, voiceNotes: voiceNotesThisMonth },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @route GET /api/admin/users
 * @description Lista con búsqueda y filtros. El responsable solo ve a su organización.
 * Query: search, plan (id o "default"), organization, status (active|inactive), page, limit
 */
router.get(
  '/users',
  [
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('limit').optional().isInt({ min: 1, max: 100 }).toInt(),
    query('search').optional().isString().isLength({ max: 100 }),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const { search, plan, organization, status, page = 1, limit = 25 } = req.query;
      const where = {};
      if (!req.scope.superadmin) where.organization_id = req.scope.organizationId;
      else if (organization === 'none') where.organization_id = null;
      else if (organization) where.organization_id = Number(organization);
      if (req.scope.superadmin && plan === 'default') where.plan_id = null;
      else if (req.scope.superadmin && plan) where.plan_id = Number(plan);
      if (status === 'active') where.is_active = true;
      if (status === 'inactive') where.is_active = false;
      if (search) {
        const like = { [Op.like]: `%${String(search).trim()}%` };
        where[Op.or] = [{ username: like }, { email: like }, { first_name: like }, { last_name: like }];
      }

      const { rows, count } = await models.User.findAndCountAll({
        where,
        attributes: USER_ATTRIBUTES,
        include: [
          { model: models.Plan, as: 'plan', attributes: ['id', 'code', 'name'] },
          { model: models.Organization, as: 'organization', attributes: ['id', 'name', 'plan_id', 'status'] },
        ],
        order: [['created_at', 'DESC']],
        limit,
        offset: (page - 1) * limit,
      });
      const activity = await monthlyActivity(rows.map(user => user.id));
      const defaultPlan = await models.Plan.findOne({ where: { is_default: true }, attributes: ['id', 'code', 'name'] });
      const orgPlans = new Map((await models.Plan.findAll({ attributes: ['id', 'code', 'name'] })).map(p => [p.id, p]));

      res.json({
        success: true,
        total: count,
        page,
        limit,
        users: rows.map(user => {
          const data = user.toJSON();
          const effective = (data.organization?.status === 'active' && orgPlans.get(data.organization.plan_id))
            || data.plan || defaultPlan;
          return {
            ...data,
            effective_plan: effective && { id: effective.id, code: effective.code, name: effective.name },
            month: activity.get(user.id),
          };
        }),
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route GET /api/admin/users/:id
 * @description Ficha de un usuario
 */
router.get('/users/:id', [param('id').isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const user = await models.User.findByPk(req.params.id, {
      attributes: USER_ATTRIBUTES,
      include: [{ model: models.Organization, as: 'organization', attributes: ['id', 'name', 'status'] }],
    });
    if (!user || (!req.scope.superadmin && user.organization_id !== req.scope.organizationId)) return notFound(res, 'Usuario');

    const [activity, conversations, plan] = await Promise.all([
      monthlyActivity([user.id]),
      models.UserConversation.count({ where: { user_id: user.id, left_at: null } }),
      organizationService.effectivePlan(user),
    ]);
    res.json({
      success: true,
      user: user.toJSON(),
      effective_plan: serializePlan(plan),
      month: activity.get(user.id),
      conversations,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * @route PATCH /api/admin/users/:id
 * @description Plan individual, activar/desactivar, cuenta empresarial (OCR), rol (solo superadmin)
 */
router.patch(
  '/users/:id',
  superadminOnly,
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('plan_id').optional({ values: 'null' }).isInt({ min: 1 }),
    body('is_active').optional().isBoolean(),
    body('account_type').optional().isIn(['personal', 'business']),
    body('role').optional().isIn(['user', 'org_admin']),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const user = await models.User.findByPk(req.params.id);
      if (!user) return notFound(res, 'Usuario');
      if (user.role === 'superadmin' && (req.body.role || req.body.is_active === false)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Un super administrador no se puede desactivar ni cambiar de rol desde el panel' });
      }
      if (req.body.role === 'org_admin' && !user.organization_id) {
        return res.status(400).json({ error: 'Bad Request', message: 'Para ser responsable tiene que pertenecer a una organización' });
      }
      if (req.body.plan_id && !(await models.Plan.findByPk(req.body.plan_id))) {
        return res.status(400).json({ error: 'Bad Request', message: 'Plan no válido' });
      }

      const updates = {};
      for (const field of ['plan_id', 'is_active', 'account_type', 'role']) {
        if (req.body[field] !== undefined) updates[field] = req.body[field];
      }
      const before = Object.fromEntries(Object.keys(updates).map(field => [field, user[field]]));
      await user.update(updates);
      audit(req, 'user.updated', { organizationId: user.organization_id, targetType: 'user', targetId: user.id, details: { before, after: updates } });
      res.json({ success: true, user: (await models.User.findByPk(user.id, { attributes: USER_ATTRIBUTES })).toJSON() });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route GET /api/admin/plans
 * @description Planes (el responsable de una organización solo ve el suyo)
 */
router.get('/plans', async (req, res, next) => {
  try {
    if (!req.scope.superadmin) {
      const organization = await models.Organization.findByPk(req.scope.organizationId, {
        include: [{ model: models.Plan, as: 'plan' }],
      });
      return res.json({ success: true, plans: organization?.plan ? [serializePlan(organization.plan)] : [] });
    }
    const plans = await models.Plan.findAll({ order: [['price_monthly', 'ASC'], ['id', 'ASC']] });
    res.json({ success: true, plans: plans.map(serializePlan) });
  } catch (error) {
    next(error);
  }
});

const planValidators = (isCreate) => [
  (isCreate ? body('code') : body('code').optional()).isString().trim().matches(/^[a-z0-9_-]{2,30}$/),
  (isCreate ? body('name') : body('name').optional()).isString().trim().isLength({ min: 2, max: 80 }),
  body('description').optional({ values: 'null' }).isString().isLength({ max: 2000 }),
  body('price_monthly').optional().isFloat({ min: 0, max: 100000 }),
  body('currency').optional().isString().isLength({ min: 3, max: 3 }),
  ...PLAN_LIMIT_FIELDS.map(field => body(field).optional({ values: 'null' }).isInt({ min: 0 })),
  body('features').optional({ values: 'null' }).isArray({ max: 30 }),
  body('is_default').optional().isBoolean(),
  body('is_active').optional().isBoolean(),
];

const PLAN_FIELDS = ['code', 'name', 'description', 'price_monthly', 'currency', ...PLAN_LIMIT_FIELDS, 'features', 'is_default', 'is_active'];

const savePlan = async (req, res, plan) => {
  const data = Object.fromEntries(PLAN_FIELDS.filter(field => req.body[field] !== undefined).map(field => [field, req.body[field]]));
  if (data.code) {
    const duplicate = await models.Plan.findOne({ where: { code: data.code, ...(plan ? { id: { [Op.ne]: plan.id } } : {}) } });
    if (duplicate) return res.status(409).json({ error: 'Conflict', message: 'Ya existe un plan con ese código' });
  }
  if (plan?.is_default && data.is_default === false) {
    return res.status(400).json({ error: 'Bad Request', message: 'Siempre tiene que haber un plan por defecto: marcá otro como por defecto' });
  }
  const saved = plan ? await plan.update(data) : await models.Plan.create(data);
  if (data.is_default) {
    await models.Plan.update({ is_default: false }, { where: { id: { [Op.ne]: saved.id } } });
  }
  audit(req, plan ? 'plan.updated' : 'plan.created', { targetType: 'plan', targetId: saved.id, details: data });
  return res.status(plan ? 200 : 201).json({ success: true, plan: serializePlan(await models.Plan.findByPk(saved.id)) });
};

router.post('/plans', superadminOnly, planValidators(true), async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    await savePlan(req, res, null);
  } catch (error) {
    next(error);
  }
});

router.patch('/plans/:id', superadminOnly, [param('id').isInt({ min: 1 }).toInt(), ...planValidators(false)], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const plan = await models.Plan.findByPk(req.params.id);
    if (!plan) return notFound(res, 'Plan');
    await savePlan(req, res, plan);
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// Organizaciones
// ---------------------------------------------------------------------------

router.get('/organizations', superadminOnly, async (req, res, next) => {
  try {
    const organizations = await models.Organization.findAll({
      include: [{ model: models.Plan, as: 'plan' }],
      order: [['created_at', 'DESC']],
    });
    res.json({ success: true, organizations: await Promise.all(organizations.map(serializeOrganization)) });
  } catch (error) {
    next(error);
  }
});

/**
 * @route POST /api/admin/organizations
 * @description Crea una organización. Si admin_email es de una cuenta sin organización, queda como
 * responsable al instante; si no tiene cuenta, se le manda una invitación como responsable.
 */
router.post(
  '/organizations',
  superadminOnly,
  [
    body('name').isString().trim().isLength({ min: 2, max: 120 }),
    body('plan_id').isInt({ min: 1 }),
    body('seats').isInt({ min: 1, max: 10000 }),
    body('admin_email').optional({ values: 'falsy' }).isEmail(),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const plan = await models.Plan.findByPk(req.body.plan_id);
      if (!plan) return res.status(400).json({ error: 'Bad Request', message: 'Plan no válido' });

      const organization = await models.Organization.create({
        name: req.body.name,
        plan_id: plan.id,
        seats: req.body.seats,
        created_by: req.userId,
      });
      audit(req, 'organization.created', { organizationId: organization.id, targetType: 'organization', targetId: organization.id, details: { name: organization.name, plan: plan.code, seats: organization.seats } });

      let admin = null;
      if (req.body.admin_email) {
        const email = organizationService.normalizeEmail(req.body.admin_email);
        const existing = await models.User.findOne({ where: sequelize.where(sequelize.fn('lower', sequelize.col('email')), email) });
        if (existing && !existing.organization_id) {
          await existing.update({ organization_id: organization.id, role: existing.role === 'superadmin' ? 'superadmin' : 'org_admin' });
          audit(req, 'member.added', { organizationId: organization.id, targetType: 'user', targetId: existing.id, details: { role: 'org_admin' } });
          admin = { email, status: 'added' };
        } else if (existing) {
          admin = { email, status: 'other_organization' };
        } else {
          const result = await organizationService.inviteEmails({ organization, emails: [email], inviter: req.user, role: 'org_admin' });
          admin = { email, status: result.invited.length ? 'invited' : result.skipped[0]?.reason, emailSent: result.invited[0]?.emailSent };
        }
      }

      const created = await models.Organization.findByPk(organization.id, { include: [{ model: models.Plan, as: 'plan' }] });
      res.status(201).json({ success: true, organization: await serializeOrganization(created), admin });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route GET /api/admin/organizations/:id
 * @description Organización con sus integrantes e invitaciones
 */
router.get('/organizations/:id', [param('id').isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    if (!canManageOrganization(req, req.params.id)) return notFound(res, 'Organización');
    const organization = await models.Organization.findByPk(req.params.id, { include: [{ model: models.Plan, as: 'plan' }] });
    if (!organization) return notFound(res, 'Organización');

    const [members, invitations] = await Promise.all([
      models.User.findAll({ where: { organization_id: organization.id }, attributes: USER_ATTRIBUTES, order: [['first_name', 'ASC']] }),
      models.OrganizationInvitation.findAll({
        where: { organization_id: organization.id, accepted_at: null },
        order: [['created_at', 'DESC']],
        limit: 200,
      }),
    ]);
    const activity = await monthlyActivity(members.map(member => member.id));
    res.json({
      success: true,
      organization: await serializeOrganization(organization),
      members: members.map(member => ({ ...member.toJSON(), month: activity.get(member.id) })),
      invitations: invitations.map(invitation => ({
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: organizationService.invitationStatus(invitation),
        expires_at: invitation.expires_at,
        sent_at: invitation.sent_at,
        created_at: invitation.created_at,
      })).filter(invitation => invitation.status !== 'revoked'),
    });
  } catch (error) {
    next(error);
  }
});

router.patch(
  '/organizations/:id',
  superadminOnly,
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('name').optional().isString().trim().isLength({ min: 2, max: 120 }),
    body('plan_id').optional().isInt({ min: 1 }),
    body('seats').optional().isInt({ min: 1, max: 10000 }),
    body('status').optional().isIn(['active', 'suspended']),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const organization = await models.Organization.findByPk(req.params.id);
      if (!organization) return notFound(res, 'Organización');
      if (req.body.plan_id && !(await models.Plan.findByPk(req.body.plan_id))) {
        return res.status(400).json({ error: 'Bad Request', message: 'Plan no válido' });
      }
      if (req.body.seats !== undefined) {
        const usage = await organizationService.seatUsage(organization.id);
        if (req.body.seats < usage.used) {
          return res.status(400).json({
            error: 'Bad Request',
            message: `Hay ${usage.used} licencias en uso (integrantes + invitaciones pendientes): no se puede bajar a ${req.body.seats}`,
          });
        }
      }
      const updates = Object.fromEntries(['name', 'plan_id', 'seats', 'status']
        .filter(field => req.body[field] !== undefined).map(field => [field, req.body[field]]));
      await organization.update(updates);
      audit(req, 'organization.updated', { organizationId: organization.id, targetType: 'organization', targetId: organization.id, details: updates });
      const updated = await models.Organization.findByPk(organization.id, { include: [{ model: models.Plan, as: 'plan' }] });
      res.json({ success: true, organization: await serializeOrganization(updated) });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * @route POST /api/admin/organizations/:id/invitations
 * @description Invita por correo (emails: lista). Solo el superadmin puede invitar responsables.
 */
router.post(
  '/organizations/:id/invitations',
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('emails').isArray({ min: 1, max: 50 }),
    body('emails.*').isEmail(),
    body('role').optional().isIn(['member', 'org_admin']),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      if (!canManageOrganization(req, req.params.id)) return notFound(res, 'Organización');
      const organization = await models.Organization.findByPk(req.params.id);
      if (!organization) return notFound(res, 'Organización');
      if (organization.status !== 'active') {
        return res.status(400).json({ error: 'Bad Request', message: 'La organización está suspendida' });
      }
      const role = req.scope.superadmin ? (req.body.role || 'member') : 'member';
      const result = await organizationService.inviteEmails({ organization, emails: req.body.emails, inviter: req.user, role });
      if (result.invited.length) {
        audit(req, 'invitation.sent', { organizationId: organization.id, targetType: 'organization', targetId: organization.id, details: { emails: result.invited.map(item => item.email), role } });
      }
      res.status(result.invited.length ? 201 : 200).json({ success: true, ...result, seats: await organizationService.seatUsage(organization.id) });
    } catch (error) {
      next(error);
    }
  }
);

const findInvitation = async (req, res) => {
  if (!canManageOrganization(req, req.params.id)) {
    notFound(res, 'Invitación');
    return null;
  }
  const invitation = await models.OrganizationInvitation.findOne({
    where: { id: req.params.invitationId, organization_id: req.params.id },
    include: [{ model: models.Organization, as: 'organization' }],
  });
  if (!invitation) notFound(res, 'Invitación');
  return invitation;
};

router.post('/organizations/:id/invitations/:invitationId/resend', [param('id').isInt().toInt(), param('invitationId').isInt().toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const invitation = await findInvitation(req, res);
    if (!invitation) return;
    if (invitation.accepted_at || invitation.revoked_at) {
      return res.status(400).json({ error: 'Bad Request', message: 'La invitación ya fue aceptada o cancelada' });
    }
    // Una vencida vuelve a reservar licencia: tiene que haber una libre
    if (organizationService.invitationStatus(invitation) === 'expired') {
      const usage = await organizationService.seatUsage(invitation.organization_id);
      if (usage.used >= invitation.organization.seats) {
        return res.status(400).json({ error: 'Bad Request', message: 'No quedan licencias libres' });
      }
    }
    const sent = await organizationService.sendInvitationEmail(invitation, invitation.organization, req.user);
    audit(req, 'invitation.resent', { organizationId: invitation.organization_id, targetType: 'invitation', targetId: invitation.id, details: { email: invitation.email } });
    res.json({ success: true, emailSent: sent });
  } catch (error) {
    next(error);
  }
});

router.delete('/organizations/:id/invitations/:invitationId', [param('id').isInt().toInt(), param('invitationId').isInt().toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const invitation = await findInvitation(req, res);
    if (!invitation) return;
    if (invitation.accepted_at) {
      return res.status(400).json({ error: 'Bad Request', message: 'La invitación ya fue aceptada' });
    }
    await invitation.update({ revoked_at: new Date() });
    audit(req, 'invitation.revoked', { organizationId: invitation.organization_id, targetType: 'invitation', targetId: invitation.id, details: { email: invitation.email } });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @route DELETE /api/admin/organizations/:id/members/:userId
 * @description Quita a un integrante: su cuenta sigue, vuelve a su plan individual (o al por defecto)
 */
router.delete('/organizations/:id/members/:userId', [param('id').isInt().toInt(), param('userId').isInt().toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    if (!canManageOrganization(req, req.params.id)) return notFound(res, 'Integrante');
    if (req.params.userId === req.userId && !req.scope.superadmin) {
      return res.status(400).json({ error: 'Bad Request', message: 'No podés quitarte a vos mismo de la organización' });
    }
    const user = await models.User.findOne({ where: { id: req.params.userId, organization_id: req.params.id } });
    if (!user) return notFound(res, 'Integrante');
    await user.update({ organization_id: null, role: user.role === 'org_admin' ? 'user' : user.role });
    audit(req, 'member.removed', { organizationId: req.params.id, targetType: 'user', targetId: user.id });
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

/**
 * @route GET /api/admin/audit
 * @description Últimas acciones (el responsable ve solo las de su organización)
 */
router.get('/audit', async (req, res, next) => {
  try {
    const entries = await models.AdminAuditLog.findAll({
      where: req.scope.superadmin ? {} : { organization_id: req.scope.organizationId },
      include: [{ model: models.User, as: 'admin', attributes: ['id', 'username', 'first_name', 'last_name'] }],
      order: [['created_at', 'DESC']],
      limit: 100,
    });
    res.json({ success: true, entries: entries.map(entry => entry.toJSON()) });
  } catch (error) {
    next(error);
  }
});

// ============================================
// Moderación: denuncias (super admin: todas; responsable: las de su organización)
// ============================================

const MODERATION_MESSAGES = {
  report_not_found: 'Denuncia no encontrada',
  already_resolved: 'Esa denuncia ya fue resuelta',
  cannot_moderate_admin: 'No se puede moderar a un administrador desde una denuncia',
  forbidden: 'Solo el super administrador puede desactivar cuentas',
  invalid_days: 'La suspensión es de 1, 7 o 30 días',
  no_message: 'Esta denuncia no es de un mensaje',
  user_not_found: 'Usuario no encontrado',
};

const moderationError = (res, next, error) => {
  if (error instanceof ModerationError) {
    return res.status(error.status).json({ error: error.code, message: MODERATION_MESSAGES[error.code] || error.code });
  }
  return next(error);
};

/**
 * @route GET /api/admin/reports?status=pending|closed|all&before=<id>
 */
router.get(
  '/reports',
  [query('status').optional().isIn(['pending', 'closed', 'all']), query('before').optional().isInt({ min: 1 }).toInt()],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const result = await reportService.listForAdmin(req.scope, { status: req.query.status || 'pending', beforeId: req.query.before });
      res.json({ success: true, ...result });
    } catch (error) {
      moderationError(res, next, error);
    }
  }
);

/**
 * @route GET /api/admin/reports/:id
 */
router.get('/reports/:id', [param('id').isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    res.json({ success: true, report: await reportService.detailForAdmin(req.scope, req.params.id) });
  } catch (error) {
    moderationError(res, next, error);
  }
});

/**
 * @route POST /api/admin/reports/:id/resolve
 * @body { action: dismiss|delete_message|suspend|deactivate, days?: 1|7|30, note? }
 */
router.post(
  '/reports/:id/resolve',
  [
    param('id').isInt({ min: 1 }).toInt(),
    body('action').isIn(REPORT_ACTIONS),
    body('days').optional().isInt().toInt(),
    body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  ],
  async (req, res, next) => {
    try {
      if (!validate(req, res)) return;
      const { report, target, details } = await reportService.resolve({
        scope: req.scope,
        adminId: req.userId,
        io: req.app.get('io'),
        id: req.params.id,
        action: req.body.action,
        days: req.body.days,
        note: req.body.note,
      });
      audit(req, `report.${req.body.action}`, {
        organizationId: report.organization_id,
        targetType: 'user',
        targetId: target?.id ?? null,
        details: { report_id: report.id, reason: report.reason, ...details, email: target?.email },
      });
      res.json({ success: true, report });
    } catch (error) {
      moderationError(res, next, error);
    }
  }
);

/**
 * @route POST /api/admin/users/:id/unsuspend
 * @description Levanta una suspensión antes de tiempo
 */
router.post('/users/:id/unsuspend', [param('id').isInt({ min: 1 }).toInt()], async (req, res, next) => {
  try {
    if (!validate(req, res)) return;
    const user = await reportService.liftSuspension(req.scope, req.params.id);
    audit(req, 'user.unsuspended', { organizationId: user.organization_id, targetType: 'user', targetId: user.id, details: { email: user.email } });
    res.json({ success: true });
  } catch (error) {
    moderationError(res, next, error);
  }
});

module.exports = router;
