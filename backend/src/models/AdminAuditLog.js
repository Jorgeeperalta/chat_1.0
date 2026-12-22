/**
 * @file Modelo AdminAuditLog
 * @description Qué hizo cada administrador (super admin o responsable de organización) y cuándo.
 */

/**
 * @param {import('sequelize').Sequelize} sequelize
 * @param {import('sequelize').DataTypes} DataTypes
 * @returns {import('sequelize').Model} Modelo AdminAuditLog
 */
module.exports = (sequelize, DataTypes) => {
  const AdminAuditLog = sequelize.define(
    'AdminAuditLog',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      admin_user_id: { type: DataTypes.INTEGER, allowNull: false, field: 'admin_user_id' },
      // Organización afectada (para que cada responsable vea solo lo suyo)
      organization_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null, field: 'organization_id' },
      action: { type: DataTypes.STRING(60), allowNull: false },
      target_type: { type: DataTypes.STRING(30), allowNull: true, defaultValue: null, field: 'target_type' },
      target_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null, field: 'target_id' },
      details: { type: DataTypes.JSON, allowNull: true, defaultValue: null },
    },
    {
      tableName: 'admin_audit_log',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
      freezeTableName: true,
      indexes: [{ fields: ['created_at'] }, { fields: ['organization_id'] }],
    }
  );

  return AdminAuditLog;
};
