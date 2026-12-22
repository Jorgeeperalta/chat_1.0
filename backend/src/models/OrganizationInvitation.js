/**
 * @file Modelo OrganizationInvitation
 * @description Invitación por correo a sumarse a una organización. Se guarda solo el hash del
 * token del enlace (igual que en la recuperación de contraseña). Mientras está pendiente,
 * reserva una licencia.
 */

/**
 * @param {import('sequelize').Sequelize} sequelize
 * @param {import('sequelize').DataTypes} DataTypes
 * @returns {import('sequelize').Model} Modelo OrganizationInvitation
 */
module.exports = (sequelize, DataTypes) => {
  const OrganizationInvitation = sequelize.define(
    'OrganizationInvitation',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      organization_id: { type: DataTypes.INTEGER, allowNull: false, field: 'organization_id' },
      email: { type: DataTypes.STRING(255), allowNull: false },
      // member = integrante; org_admin = responsable (puede invitar y quitar)
      role: { type: DataTypes.ENUM('member', 'org_admin'), allowNull: false, defaultValue: 'member' },
      token_hash: { type: DataTypes.CHAR(64), allowNull: false, field: 'token_hash' },
      invited_by: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null, field: 'invited_by' },
      expires_at: { type: DataTypes.DATE, allowNull: false, field: 'expires_at' },
      accepted_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null, field: 'accepted_at' },
      accepted_user_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null, field: 'accepted_user_id' },
      revoked_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null, field: 'revoked_at' },
      sent_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null, field: 'sent_at' },
    },
    {
      tableName: 'organization_invitations',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
      indexes: [
        { unique: true, fields: ['token_hash'], name: 'uq_org_invitation_token' },
        { fields: ['organization_id'] },
        { fields: ['email'] },
      ],
    }
  );

  return OrganizationInvitation;
};
