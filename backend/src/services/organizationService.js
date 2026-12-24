/**
 * @file Organizaciones, licencias e invitaciones
 * @description
 *  - Una organización compra N licencias de un plan. Cada integrante tiene su propio cupo.
 *  - Licencias en uso = integrantes + invitaciones pendientes (una invitación reserva su lugar).
 *  - Invitar: se manda un enlace por correo (token de un solo uso, vence a los 7 días; en la base
 *    solo queda su hash). Al aceptarlo, la cuenta con ese mismo correo pasa a la organización.
 */

const crypto = require('crypto');
const { Op } = require('sequelize');
const config = require('../config');
const logger = require('../utils/logger');
const { models, sequelize } = require('../models');
const mailService = require('./mailService');

const INVITATION_DAYS = 7;

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const normalizeEmail = (email) => String(email || '').trim().toLowerCase();

/** Condición de "invitación pendiente" (ni aceptada, ni cancelada, ni vencida) */
const pendingWhere = () => ({
  accepted_at: null,
  revoked_at: null,
  expires_at: { [Op.gt]: new Date() },
});

/**
 * Estado de una invitación para mostrar en el panel
 * @returns {'pending'|'accepted'|'revoked'|'expired'}
 */
const invitationStatus = (invitation) => {
  if (invitation.accepted_at) return 'accepted';
  if (invitation.revoked_at) return 'revoked';
  if (new Date(invitation.expires_at) <= new Date()) return 'expired';
  return 'pending';
};

/**
 * @param {number} organizationId
 * @returns {Promise<{members: number, pending: number, used: number}>}
 */
const seatUsage = async (organizationId) => {
  const [members, pending] = await Promise.all([
    models.User.count({ where: { organization_id: organizationId } }),
    models.OrganizationInvitation.count({ where: { organization_id: organizationId, ...pendingWhere() } }),
  ]);
  return { members, pending, used: members + pending };
};

/**
 * Plan que rige para un usuario: el de su organización activa, si no el suyo, si no el por defecto
 * @param {Object} user - Con plan_id y organization_id
 * @returns {Promise<Object|null>} Plan
 */
const effectivePlan = async (user) => {
  if (user?.organization_id) {
    const organization = await models.Organization.findByPk(user.organization_id, {
      include: [{ model: models.Plan, as: 'plan' }],
    });
    if (organization?.status === 'active' && organization.plan) return organization.plan;
  }
  if (user?.plan_id) {
    const plan = await models.Plan.findByPk(user.plan_id);
    if (plan) return plan;
  }
  return models.Plan.findOne({ where: { is_default: true } });
};

// ---------------------------------------------------------------------------
// Correo de invitación
// ---------------------------------------------------------------------------

const EMAILS = {
  es: {
    subject: (org) => `${org} te invitó a Converxar`,
    body: (inviter, org) => `${inviter} te invitó a sumarte a ${org} en Converxar, el chat que traduce tus mensajes, notas de voz y videollamadas.`,
    button: 'Aceptar la invitación',
    expires: (days) => `La invitación vence en ${days} días.`,
    ignore: 'Si no esperabas esta invitación, podés ignorar este correo.',
  },
  en: {
    subject: (org) => `${org} invited you to Converxar`,
    body: (inviter, org) => `${inviter} invited you to join ${org} on Converxar, the chat that translates your messages, voice notes and video calls.`,
    button: 'Accept the invitation',
    expires: (days) => `The invitation expires in ${days} days.`,
    ignore: "If you weren't expecting this invitation, you can ignore this email.",
  },
  pt: {
    subject: (org) => `${org} convidou você para o Converxar`,
    body: (inviter, org) => `${inviter} convidou você para entrar em ${org} no Converxar, o chat que traduz suas mensagens, áudios e videochamadas.`,
    button: 'Aceitar o convite',
    expires: (days) => `O convite vence em ${days} dias.`,
    ignore: 'Se você não esperava este convite, pode ignorar este e-mail.',
  },
  fr: {
    subject: (org) => `${org} vous invite sur Converxar`,
    body: (inviter, org) => `${inviter} vous invite à rejoindre ${org} sur Converxar, le chat qui traduit vos messages, vocaux et appels vidéo.`,
    button: "Accepter l'invitation",
    expires: (days) => `L'invitation expire dans ${days} jours.`,
    ignore: "Si vous n'attendiez pas cette invitation, ignorez cet e-mail.",
  },
  de: {
    subject: (org) => `${org} hat dich zu Converxar eingeladen`,
    body: (inviter, org) => `${inviter} hat dich eingeladen, ${org} auf Converxar beizutreten – dem Chat, der deine Nachrichten, Sprachnachrichten und Videoanrufe übersetzt.`,
    button: 'Einladung annehmen',
    expires: (days) => `Die Einladung läuft in ${days} Tagen ab.`,
    ignore: 'Wenn du diese Einladung nicht erwartet hast, ignoriere diese E-Mail.',
  },
  it: {
    subject: (org) => `${org} ti ha invitato su Converxar`,
    body: (inviter, org) => `${inviter} ti ha invitato a unirti a ${org} su Converxar, la chat che traduce messaggi, vocali e videochiamate.`,
    button: "Accetta l'invito",
    expires: (days) => `L'invito scade tra ${days} giorni.`,
    ignore: "Se non aspettavi questo invito, puoi ignorare questa email.",
  },
};

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const displayName = (user) => `${user?.first_name || ''} ${user?.last_name || ''}`.trim() || user?.username || 'Converxar';

const buildInvitationEmail = ({ inviterName, organizationName, link, languageCode }) => {
  const t = EMAILS[String(languageCode || '').slice(0, 2)] || EMAILS.es;
  const text = [t.body(inviterName, organizationName), '', link, '', t.expires(INVITATION_DAYS), t.ignore].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6fb;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
  <div style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">
    <h1 style="margin:0 0 16px;font-size:20px;color:#1565c0">Converxar</h1>
    <p style="margin:0 0 20px">${escapeHtml(t.body(inviterName, organizationName))}</p>
    <p style="margin:0 0 24px;text-align:center">
      <a href="${escapeHtml(link)}" style="display:inline-block;background:#1565c0;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:8px;font-weight:bold">${escapeHtml(t.button)}</a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#6b7280">${escapeHtml(t.expires(INVITATION_DAYS))}</p>
    <p style="margin:0 0 16px;font-size:13px;color:#6b7280">${escapeHtml(t.ignore)}</p>
    <p style="margin:0;font-size:12px;color:#9ca3af;word-break:break-all">${escapeHtml(link)}</p>
  </div>
</body></html>`;
  return { subject: t.subject(organizationName), text, html };
};

/**
 * Crea (o renueva) el token de una invitación y manda el correo
 * @returns {Promise<boolean>} Si se pudo enviar
 */
const sendInvitationEmail = async (invitation, organization, inviter) => {
  const token = crypto.randomBytes(32).toString('hex');
  await invitation.update({
    token_hash: hashToken(token),
    expires_at: new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000),
    sent_at: new Date(),
  });

  const inviterWithLanguage = inviter && await models.User.findByPk(inviter.id, {
    include: [{ model: models.Language, as: 'preferredLanguage', attributes: ['code'] }],
  });
  const link = `${config.appUrl}/auth/invite?token=${token}`;
  try {
    const sent = await mailService.sendMail({
      to: invitation.email,
      ...buildInvitationEmail({
        inviterName: displayName(inviterWithLanguage || inviter),
        organizationName: organization.name,
        link,
        languageCode: inviterWithLanguage?.preferredLanguage?.code,
      }),
    });
    if (!sent && config.isDevelopment) logger.warn(`✉️ (desarrollo, sin SMTP) Invitación a ${invitation.email}: ${link}`);
    return sent;
  } catch (error) {
    logger.error(`❌ No se pudo enviar la invitación ${invitation.id}: ${error.message}`);
    return false;
  }
};

/**
 * Invita una lista de correos. No se puede pasar del total de licencias.
 * @param {Object} params
 * @param {Object} params.organization
 * @param {string[]} params.emails
 * @param {Object} params.inviter - Usuario que invita
 * @param {'member'|'org_admin'} [params.role]
 * @returns {Promise<{invited: Array, skipped: Array}>}
 */
const inviteEmails = async ({ organization, emails, inviter, role = 'member' }) => {
  const unique = [...new Set(emails.map(normalizeEmail).filter(Boolean))];
  const invited = [];
  const skipped = [];

  const usage = await seatUsage(organization.id);
  let free = organization.seats - usage.used;

  for (const email of unique) {
    const existingUser = await models.User.findOne({
      where: sequelize.where(sequelize.fn('lower', sequelize.col('email')), email),
      attributes: ['id', 'organization_id'],
    });
    if (existingUser?.organization_id === organization.id) {
      skipped.push({ email, reason: 'already_member' });
      continue;
    }
    if (existingUser?.organization_id) {
      skipped.push({ email, reason: 'other_organization' });
      continue;
    }
    const pending = await models.OrganizationInvitation.findOne({
      where: { organization_id: organization.id, email, ...pendingWhere() },
    });
    if (pending) {
      skipped.push({ email, reason: 'already_invited' });
      continue;
    }
    if (free <= 0) {
      skipped.push({ email, reason: 'no_seats' });
      continue;
    }

    const invitation = await models.OrganizationInvitation.create({
      organization_id: organization.id,
      email,
      role,
      token_hash: hashToken(crypto.randomBytes(32).toString('hex')),
      invited_by: inviter.id,
      expires_at: new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000),
    });
    free -= 1;
    const sent = await sendInvitationEmail(invitation, organization, inviter);
    invited.push({ id: invitation.id, email, emailSent: sent });
  }
  return { invited, skipped };
};

/**
 * Invitación vigente a partir del token del enlace
 * @returns {Promise<Object|null>} Con su organización
 */
const findValidInvitation = async (token) => {
  if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
  const invitation = await models.OrganizationInvitation.findOne({
    where: { token_hash: hashToken(token), ...pendingWhere() },
    include: [{ model: models.Organization, as: 'organization' }],
  });
  if (!invitation || invitation.organization?.status !== 'active') return null;
  return invitation;
};

/**
 * El usuario acepta la invitación: pasa a la organización (con el rol de la invitación)
 * @param {string} token
 * @param {Object} user - Instancia de User (su correo tiene que ser el invitado)
 * @returns {Promise<{ok: boolean, error?: string, organization?: Object}>}
 */
const acceptInvitation = async (token, user) => {
  const invitation = await findValidInvitation(token);
  if (!invitation) return { ok: false, error: 'invalid_invitation' };
  if (normalizeEmail(user.email) !== invitation.email) return { ok: false, error: 'email_mismatch' };
  if (user.organization_id && user.organization_id !== invitation.organization_id) {
    return { ok: false, error: 'other_organization' };
  }

  // Se marca usada antes que nada: dos clics seguidos no la aceptan dos veces
  const [claimed] = await models.OrganizationInvitation.update(
    { accepted_at: new Date(), accepted_user_id: user.id },
    { where: { id: invitation.id, accepted_at: null } }
  );
  if (!claimed) return { ok: false, error: 'invalid_invitation' };

  const updates = { organization_id: invitation.organization_id };
  if (invitation.role === 'org_admin' && user.role !== 'superadmin') updates.role = 'org_admin';
  await user.update(updates);
  await models.AdminAuditLog.create({
    admin_user_id: user.id,
    organization_id: invitation.organization_id,
    action: 'invitation.accepted',
    target_type: 'user',
    target_id: user.id,
    details: { invitationId: invitation.id, role: invitation.role },
  });
  logger.info(`🏢 Usuario ${user.id} se sumó a la organización ${invitation.organization_id}`);
  return { ok: true, organization: invitation.organization };
};

module.exports = {
  INVITATION_DAYS,
  hashToken,
  normalizeEmail,
  pendingWhere,
  invitationStatus,
  seatUsage,
  effectivePlan,
  inviteEmails,
  sendInvitationEmail,
  findValidInvitation,
  acceptInvitation,
};
