/**
 * @file Modelo PollVote
 * @description Un voto: un solo voto por usuario y encuesta (índice único), y no se puede cambiar.
 * En las encuestas anónimas quién votó qué nunca sale de la base: la API solo devuelve totales.
 */

module.exports = (sequelize, DataTypes) => {
  const PollVote = sequelize.define(
    'PollVote',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      poll_id: { type: DataTypes.INTEGER, allowNull: false },
      option_id: { type: DataTypes.INTEGER, allowNull: false },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
    },
    {
      tableName: 'poll_votes',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
      freezeTableName: true,
      indexes: [
        { unique: true, fields: ['poll_id', 'user_id'], name: 'uq_poll_vote_per_user' },
        { fields: ['option_id'], name: 'idx_poll_votes_option' },
      ],
    }
  );

  return PollVote;
};
