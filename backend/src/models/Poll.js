/**
 * @file Modelo Poll
 * @description Encuesta de un grupo. Aparece en el chat como un mensaje de tipo 'poll'
 * (message_id). La pregunta se escribe en el idioma del autor y se traduce a los idiomas de los
 * integrantes (question_translations: { "en": "...", "fr": "..." }).
 */

/**
 * @typedef {Object} PollAttributes
 * @property {number} id
 * @property {number} conversation_id - Grupo (conversations.type = 'group')
 * @property {number|null} message_id - Mensaje del chat que la muestra
 * @property {number} author_id
 * @property {string} question
 * @property {number|null} source_language_id - Idioma en que la escribió el autor
 * @property {Object<string,string>|null} question_translations
 * @property {boolean} anonymous
 * @property {Date|null} closes_at - Cierre automático
 * @property {Date|null} closed_at - Cierre manual
 */

module.exports = (sequelize, DataTypes) => {
  const Poll = sequelize.define(
    'Poll',
    {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      conversation_id: { type: DataTypes.INTEGER, allowNull: false },
      message_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
      author_id: { type: DataTypes.INTEGER, allowNull: false },
      question: { type: DataTypes.STRING(300), allowNull: false },
      source_language_id: { type: DataTypes.INTEGER, allowNull: true, defaultValue: null },
      question_translations: { type: DataTypes.JSON, allowNull: true, defaultValue: null },
      anonymous: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      closes_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
      closed_at: { type: DataTypes.DATE, allowNull: true, defaultValue: null },
    },
    {
      tableName: 'polls',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: false,
      underscored: true,
      freezeTableName: true,
      indexes: [
        { fields: ['conversation_id'], name: 'idx_polls_conversation' },
        { fields: ['message_id'], name: 'idx_polls_message' },
      ],
    }
  );

  /** ¿Está cerrada (a mano o porque pasó la hora de cierre)? */
  Poll.prototype.isClosed = function (now = new Date()) {
    return Boolean(this.closed_at) || (this.closes_at !== null && this.closes_at !== undefined && new Date(this.closes_at) <= now);
  };

  return Poll;
};
