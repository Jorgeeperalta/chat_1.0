/**
 * @file Modelo LearnItem
 * @description Una práctica de la sala "Aprender": lo que el usuario grabó o escribió y, frase
 * por frase, la traducción al idioma que aprende, la guía para pronunciarla y la voz que la dice.
 * Es solo del usuario (nadie más la ve) y sirve de historial.
 */

/**
 * @typedef {Object} LearnItemAttributes
 * @property {number} id
 * @property {number} user_id
 * @property {'audio'|'text'} source_type
 * @property {string} source_text - Lo que dijo o escribió
 * @property {string|null} audio_url - Su grabación (solo audio)
 * @property {number} target_language_id - Idioma que aprende
 * @property {Array<{start,end,text,translation,pronunciation,audio_url}>} segments
 */

module.exports = (sequelize, DataTypes) => {
  const LearnItem = sequelize.define(
    'LearnItem',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      user_id: { type: DataTypes.INTEGER, allowNull: false },
      source_type: { type: DataTypes.ENUM('audio', 'text'), allowNull: false },
      source_text: { type: DataTypes.TEXT, allowNull: false },
      audio_url: { type: DataTypes.STRING(500), allowNull: true, defaultValue: null },
      target_language_id: { type: DataTypes.INTEGER, allowNull: false },
      segments: { type: DataTypes.JSON, allowNull: false },
    },
    {
      tableName: 'learn_items',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
      indexes: [{ fields: ['user_id', 'created_at'], name: 'idx_learn_items_user_date' }],
    }
  );

  return LearnItem;
};
