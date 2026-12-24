/**
 * @file Modelo UserBlock
 * @description Un usuario bloqueó a otro: no pueden escribirse por privado ni llamarse, y quien
 * bloqueó no recibe notificaciones de esa persona. En los grupos se siguen viendo.
 */

module.exports = (sequelize, DataTypes) => {
  const UserBlock = sequelize.define(
    'UserBlock',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      blocker_id: { type: DataTypes.INTEGER, allowNull: false },
      blocked_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      tableName: 'user_blocks',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
      freezeTableName: true,
      indexes: [
        { unique: true, fields: ['blocker_id', 'blocked_id'], name: 'uq_user_blocks_pair' },
        { fields: ['blocked_id'], name: 'idx_user_blocks_blocked' },
      ],
    }
  );

  return UserBlock;
};
