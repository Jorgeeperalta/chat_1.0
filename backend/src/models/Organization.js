/**
 * @file Modelo Organization
 * @description Organización que compra licencias de un plan. Cada integrante tiene su propio cupo
 * (el del plan de la organización); la organización solo agrupa para pagar y administrar.
 */

/**
 * @param {import('sequelize').Sequelize} sequelize
 * @param {import('sequelize').DataTypes} DataTypes
 * @returns {import('sequelize').Model} Modelo Organization
 */
module.exports = (sequelize, DataTypes) => {
  const Organization = sequelize.define(
    'Organization',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      name: { type: DataTypes.STRING(120), allowNull: false },
      plan_id: { type: DataTypes.INTEGER, allowNull: false, field: 'plan_id' },
      // Licencias compradas: integrantes + invitaciones pendientes no pueden superarlas
      seats: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
      status: { type: DataTypes.ENUM('active', 'suspended'), allowNull: false, defaultValue: 'active' },
      created_by: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null, field: 'created_by' },
    },
    {
      tableName: 'organizations',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
    }
  );

  return Organization;
};
