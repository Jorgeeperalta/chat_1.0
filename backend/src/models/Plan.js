/**
 * @file Modelo Plan
 * @description Plan de servicio con sus límites mensuales. Un límite NULL = sin límite.
 * El plan "por defecto" (is_default) es el de quien no tiene plan asignado ni organización.
 */

/**
 * @param {import('sequelize').Sequelize} sequelize
 * @param {import('sequelize').DataTypes} DataTypes
 * @returns {import('sequelize').Model} Modelo Plan
 */
module.exports = (sequelize, DataTypes) => {
  const limit = (field) => ({ type: DataTypes.INTEGER, allowNull: true, defaultValue: null, field });

  const Plan = sequelize.define(
    'Plan',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
      code: { type: DataTypes.STRING(30), allowNull: false },
      name: { type: DataTypes.STRING(80), allowNull: false },
      description: { type: DataTypes.TEXT, allowNull: true, defaultValue: null },
      price_monthly: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0, field: 'price_monthly' },
      currency: { type: DataTypes.CHAR(3), allowNull: false, defaultValue: 'USD' },
      monthly_messages: limit('monthly_messages'),
      monthly_text_chars: limit('monthly_text_chars'),
      monthly_audio_minutes: limit('monthly_audio_minutes'),
      monthly_ocr_pages: limit('monthly_ocr_pages'),
      monthly_storage_mb: limit('monthly_storage_mb'),
      monthly_call_minutes: limit('monthly_call_minutes'),
      monthly_caption_minutes: limit('monthly_caption_minutes'),
      features: { type: DataTypes.JSON, allowNull: true, defaultValue: null },
      is_default: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false, field: 'is_default' },
      is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true, field: 'is_active' },
    },
    {
      tableName: 'plans',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
      indexes: [{ unique: true, fields: ['code'], name: 'uq_plans_code' }],
    }
  );

  return Plan;
};
