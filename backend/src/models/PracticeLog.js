/**
 * @file Modelo PracticeLog
 * @description Cada vez que alguien abre el modo práctica de una nota de voz. Es la base para
 * las rachas, el XP y las insignias (se calcularán en el servidor, nunca en el cliente).
 */

module.exports = (sequelize, DataTypes) => {
  const PracticeLog = sequelize.define(
    'PracticeLog',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      message_id: { type: DataTypes.INTEGER, allowNull: false },
      language_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      tableName: 'practice_logs',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
      freezeTableName: true,
      indexes: [{ fields: ['user_id', 'created_at'], name: 'idx_practice_logs_user_date' }],
    }
  );

  return PracticeLog;
};
