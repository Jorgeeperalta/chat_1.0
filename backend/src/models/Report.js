/**
 * @file Modelo Report
 * @description Denuncia de un mensaje o de un usuario. Se guarda una copia del mensaje
 * (message_snapshot) porque el autor podría editarlo o borrarlo después. Quien es denunciado nunca
 * sabe quién lo denunció. organization_id es la organización del denunciado: define qué
 * responsable de organización puede moderarla (el super administrador ve todas).
 */

const REPORT_REASONS = ['spam', 'harassment', 'sexual', 'violence', 'hate', 'impersonation', 'other'];
const REPORT_ACTIONS = ['dismiss', 'delete_message', 'suspend', 'deactivate'];

module.exports = (sequelize, DataTypes) => {
  const Report = sequelize.define(
    'Report',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      type: { type: DataTypes.ENUM('message', 'user'), allowNull: false },
      reporter_id: { type: DataTypes.INTEGER, allowNull: false },
      reported_user_id: { type: DataTypes.INTEGER, allowNull: false },
      message_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
      conversation_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
      organization_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
      reason: { type: DataTypes.ENUM(...REPORT_REASONS), allowNull: false },
      comment: { type: DataTypes.STRING(500), allowNull: true, defaultValue: null },
      // { content, translated_content, message_type, audio_transcription, attachments: [{file_url, file_type, file_name}], sent_at }
      message_snapshot: { type: DataTypes.JSON, allowNull: true, defaultValue: null },
      status: { type: DataTypes.ENUM('pending', 'resolved', 'dismissed'), allowNull: false, defaultValue: 'pending' },
      action: { type: DataTypes.ENUM(...REPORT_ACTIONS), allowNull: true, defaultValue: null },
      resolution_note: { type: DataTypes.STRING(500), allowNull: true, defaultValue: null },
      resolved_by: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
      resolved_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    },
    {
      tableName: 'reports',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
      indexes: [
        { fields: ['status', 'created_at'], name: 'idx_reports_status' },
        { fields: ['reported_user_id'], name: 'idx_reports_reported' },
        { fields: ['organization_id'], name: 'idx_reports_organization' },
      ],
    }
  );

  return Report;
};

module.exports.REPORT_REASONS = REPORT_REASONS;
module.exports.REPORT_ACTIONS = REPORT_ACTIONS;
