/**
 * @file Modelo PollOption
 * @description Una opción de una encuesta, con sus traducciones (text_translations:
 * { "en": "...", "fr": "..." }). Los votos siempre apuntan al id de la opción, nunca al texto,
 * así el voto es el mismo aunque cada integrante vea la opción en su idioma.
 */

module.exports = (sequelize, DataTypes) => {
  const PollOption = sequelize.define(
    'PollOption',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      poll_id: { type: DataTypes.INTEGER, allowNull: false },
      text: { type: DataTypes.STRING(100), allowNull: false },
      text_translations: { type: DataTypes.JSON, allowNull: true, defaultValue: null },
      position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    },
    {
      tableName: 'poll_options',
      timestamps: false,
      underscored: true,
      freezeTableName: true,
      indexes: [{ fields: ['poll_id'], name: 'idx_poll_options_poll' }],
    }
  );

  return PollOption;
};
