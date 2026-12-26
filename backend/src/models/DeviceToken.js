/**
 * @file Modelo DeviceToken
 * @description Teléfono con la app nativa (Android/iOS, Capacitor) registrado en Firebase Cloud
 * Messaging. Es el equivalente de PushSubscription para la app instalada desde la tienda:
 * un usuario puede tener varios, uno por teléfono.
 */

/**
 * @typedef {Object} DeviceTokenAttributes
 * @property {number} id
 * @property {number} user_id
 * @property {string} token - Token de FCM del teléfono
 * @property {'android'|'ios'} platform
 */

/**
 * @param {import('sequelize').Sequelize} sequelize
 * @param {import('sequelize').DataTypes} DataTypes
 * @returns {import('sequelize').Model} Modelo DeviceToken
 */
module.exports = (sequelize, DataTypes) => {
  const DeviceToken = sequelize.define(
    'DeviceToken',
    {
      id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true,
        allowNull: false,
      },
      user_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        field: 'user_id',
      },
      token: {
        type: DataTypes.STRING(512),
        allowNull: false,
        field: 'token',
      },
      platform: {
        type: DataTypes.STRING(16),
        allowNull: false,
        defaultValue: 'android',
        field: 'platform',
      },
    },
    {
      tableName: 'device_tokens',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
      indexes: [
        { fields: ['user_id'] },
        // Sin UNIQUE (como push_subscriptions): los repetidos se evitan en el código
        { fields: [{ name: 'token', length: 191 }], name: 'idx_device_token' },
      ],
    }
  );

  return DeviceToken;
};
