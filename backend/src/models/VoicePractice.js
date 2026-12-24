/**
 * @file Modelo VoicePractice
 * @description Modo práctica de una nota de voz en un idioma: por cada frase (segmento con
 * tiempos), su traducción y una guía para pronunciar el original. Funciona como caché:
 * Mistral se consulta una sola vez por nota e idioma.
 */

/**
 * @typedef {Object} VoicePracticeAttributes
 * @property {number} id
 * @property {number} message_id - Nota de voz
 * @property {number} language_id - Idioma elegido para practicar (traducción y guía)
 * @property {Array<{start:number|null,end:number|null,text:string,translation:string,pronunciation:string}>} segments
 */

module.exports = (sequelize, DataTypes) => {
  const VoicePractice = sequelize.define(
    'VoicePractice',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      message_id: { type: DataTypes.INTEGER, allowNull: false },
      language_id: { type: DataTypes.INTEGER, allowNull: false },
      segments: { type: DataTypes.JSON, allowNull: false },
    },
    {
      tableName: 'voice_practice',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      underscored: true,
      freezeTableName: true,
      indexes: [
        { unique: true, fields: ['message_id', 'language_id'], name: 'uq_voice_practice_message_language' },
      ],
    }
  );

  return VoicePractice;
};
