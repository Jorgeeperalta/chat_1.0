/**
 * @file Modelo AiMessage
 * @description Un mensaje del chat con el asistente de IA (tutor de idiomas y ayuda de la app).
 * Cada usuario tiene una sola conversación con el asistente; es privada y se puede vaciar.
 * Los mensajes del usuario de hoy cuentan para el límite diario.
 */

/**
 * @typedef {Object} AiMessageAttributes
 * @property {number} id
 * @property {number} user_id
 * @property {'user'|'assistant'} role
 * @property {string} content
 * @property {boolean} hidden - Vaciada por el usuario: no se muestra, pero cuenta para el límite del día
 */

module.exports = (sequelize, DataTypes) => {
  const AiMessage = sequelize.define(
    'AiMessage',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      role: { type: DataTypes.ENUM('user', 'assistant'), allowNull: false },
      content: { type: DataTypes.TEXT, allowNull: false },
      hidden: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    },
    {
      tableName: 'ai_messages',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
      freezeTableName: true,
      indexes: [{ fields: ['user_id', 'created_at'], name: 'idx_ai_messages_user_date' }],
    }
  );

  return AiMessage;
};
