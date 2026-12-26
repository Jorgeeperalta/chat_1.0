/**
 * @file Índice de Modelos de Sequelize
 * @description Centraliza todos los modelos y sus relaciones
 * @author Arquitecto de Software Senior
 */

const path = require('path');
const fs = require('fs');
const Sequelize = require('sequelize');
const config = require('../config');

// Crear instancia de Sequelize
const sequelize = new Sequelize(
  config.database.name,
  config.database.user,
  config.database.password,
  {
    host: config.database.host,
    port: config.database.port,
    dialect: config.database.dialect,
    pool: config.database.pool,
    logging: config.database.logging ? console.log : false,
    timezone: config.database.timezone,
    define: {
      timestamps: true,
      underscored: true,
      paranoid: false,
      freezeTableName: true,
      // Las tablas que crea sync() deben aceptar emojis y cualquier alfabeto (como las de migrations/)
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
    },
  }
);

// Objeto para almacenar modelos
const models = {};

// Cargar modelos automáticamente desde el directorio
const modelsDir = path.join(__dirname);
const files = fs.readdirSync(modelsDir).filter(
  file => 
    file !== 'index.js' && 
    file.endsWith('.js') && 
    !file.startsWith('.')
);

// Cargar cada modelo
files.forEach(file => {
  const model = require(path.join(modelsDir, file))(sequelize, Sequelize.DataTypes);
  models[model.name] = model;
});

// ============================================
// DEFINIR RELACIONES ENTRE MODELOS
// ============================================

// Relaciones de Language
if (models.Language) {
  models.Language.hasMany(models.User, { foreignKey: 'native_language_id', as: 'nativeUsers' });
  models.Language.hasMany(models.User, { foreignKey: 'preferred_language_id', as: 'preferredUsers' });
  models.Language.hasMany(models.Message, { foreignKey: 'original_language_id', as: 'originalMessages' });
  models.Language.hasMany(models.Message, { foreignKey: 'target_language_id', as: 'targetMessages' });
  models.Language.hasMany(models.Message, { foreignKey: 'audio_transcription_language_id', as: 'transcriptionMessages' });
  models.Language.hasMany(models.TranslationCache, { foreignKey: 'source_language_id', as: 'sourceTranslations' });
  models.Language.hasMany(models.TranslationCache, { foreignKey: 'target_language_id', as: 'targetTranslations' });
}

// Relaciones de User
if (models.User) {
  models.User.belongsTo(models.Language, { foreignKey: 'native_language_id', as: 'nativeLanguage' });
  models.User.belongsTo(models.Language, { foreignKey: 'preferred_language_id', as: 'preferredLanguage' });
  models.User.hasMany(models.Conversation, { foreignKey: 'created_by', as: 'createdConversations' });
  models.User.hasMany(models.UserConversation, { foreignKey: 'user_id', as: 'userConversations' });
  models.User.hasMany(models.Message, { foreignKey: 'sender_id', as: 'sentMessages' });
  models.User.hasMany(models.UserSession, { foreignKey: 'user_id', as: 'sessions' });
  models.User.hasOne(models.UserPreference, { foreignKey: 'user_id', as: 'preferences' });
  
  // Relación N:M entre User y Conversation a través de UserConversation
  models.User.belongsToMany(models.Conversation, {
    through: models.UserConversation,
    foreignKey: 'user_id',
    otherKey: 'conversation_id',
    as: 'conversations'
  });
}

// Relaciones de Conversation
if (models.Conversation) {
  models.Conversation.hasMany(models.UserConversation, { foreignKey: 'conversation_id', as: 'participants' });
  models.Conversation.hasMany(models.Message, { foreignKey: 'conversation_id', as: 'messages' });
  models.Conversation.belongsTo(models.User, { foreignKey: 'created_by', as: 'creator' });
  models.Conversation.belongsTo(models.Message, { foreignKey: 'last_message_id', as: 'lastMessage' });
  
  // Relación N:M entre Conversation y User a través de UserConversation
  models.Conversation.belongsToMany(models.User, {
    through: models.UserConversation,
    foreignKey: 'conversation_id',
    otherKey: 'user_id',
    as: 'users'
  });
}

// Relaciones de UserConversation
if (models.UserConversation) {
  models.UserConversation.belongsTo(models.User, { foreignKey: 'user_id', as: 'user' });
  models.UserConversation.belongsTo(models.Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
  models.UserConversation.belongsTo(models.Message, { foreignKey: 'last_read_message_id', as: 'lastReadMessage' });
}

// Relaciones de Message
if (models.Message) {
  models.Message.belongsTo(models.Conversation, { foreignKey: 'conversation_id', as: 'conversation' });
  models.Message.belongsTo(models.User, { foreignKey: 'sender_id', as: 'sender' });
  models.Message.belongsTo(models.Language, { foreignKey: 'original_language_id', as: 'originalLanguage' });
  models.Message.belongsTo(models.Language, { foreignKey: 'target_language_id', as: 'targetLanguage' });
  models.Message.belongsTo(models.Language, { foreignKey: 'audio_transcription_language_id', as: 'transcriptionLanguage' });
  models.Message.hasMany(models.MessageAttachment, { foreignKey: 'message_id', as: 'attachments' });
  models.Message.belongsTo(models.Message, { foreignKey: 'reply_to_message_id', as: 'replyTo', constraints: false });
  models.Message.hasMany(models.MessageVoiceTranslation, { foreignKey: 'message_id', as: 'voiceTranslations', constraints: false });
}

// Encuestas de grupo (el mensaje del chat que las muestra apunta a la encuesta)
if (models.Poll) {
  models.Message.hasOne(models.Poll, { foreignKey: 'message_id', as: 'poll', constraints: false });
  models.Poll.belongsTo(models.Message, { foreignKey: 'message_id', as: 'message', constraints: false });
  models.Poll.belongsTo(models.User, { foreignKey: 'author_id', as: 'author', constraints: false });
  models.Poll.hasMany(models.PollOption, { foreignKey: 'poll_id', as: 'options', constraints: false });
  models.Poll.hasMany(models.PollVote, { foreignKey: 'poll_id', as: 'votes', constraints: false });
  models.PollOption.belongsTo(models.Poll, { foreignKey: 'poll_id', as: 'poll', constraints: false });
  models.PollVote.belongsTo(models.User, { foreignKey: 'user_id', as: 'user', constraints: false });
}

// Relaciones de MessageVoiceTranslation
if (models.MessageVoiceTranslation) {
  models.MessageVoiceTranslation.belongsTo(models.Message, { foreignKey: 'message_id', as: 'message', constraints: false });
  models.MessageVoiceTranslation.belongsTo(models.Language, { foreignKey: 'language_id', as: 'language', constraints: false });
}

// Relaciones de MessageAttachment
if (models.MessageAttachment) {
  models.MessageAttachment.belongsTo(models.Message, { foreignKey: 'message_id', as: 'message' });
}

// Relaciones de TranslationCache
if (models.TranslationCache) {
  models.TranslationCache.belongsTo(models.Language, { foreignKey: 'source_language_id', as: 'sourceLanguage' });
  models.TranslationCache.belongsTo(models.Language, { foreignKey: 'target_language_id', as: 'targetLanguage' });
}

// Relaciones de UserPreference
if (models.UserPreference) {
  models.UserPreference.belongsTo(models.User, { foreignKey: 'user_id', as: 'user' });
}

// Relaciones de UserSession
if (models.UserSession) {
  models.UserSession.belongsTo(models.User, { foreignKey: 'user_id', as: 'user' });
}

// Relaciones de PushSubscription
if (models.PushSubscription) {
  models.PushSubscription.belongsTo(models.User, { foreignKey: 'user_id', as: 'user' });
}

// Teléfonos con la app nativa (Firebase Cloud Messaging)
if (models.DeviceToken) {
  models.DeviceToken.belongsTo(models.User, { foreignKey: 'user_id', as: 'user' });
}

// Panel de control
if (models.Plan && models.Organization) {
  models.User.belongsTo(models.Plan, { foreignKey: 'plan_id', as: 'plan', constraints: false });
  models.User.belongsTo(models.Organization, { foreignKey: 'organization_id', as: 'organization', constraints: false });
  models.Organization.belongsTo(models.Plan, { foreignKey: 'plan_id', as: 'plan', constraints: false });
  models.Organization.hasMany(models.User, { foreignKey: 'organization_id', as: 'members', constraints: false });
  models.Organization.hasMany(models.OrganizationInvitation, { foreignKey: 'organization_id', as: 'invitations', constraints: false });
  models.OrganizationInvitation.belongsTo(models.Organization, { foreignKey: 'organization_id', as: 'organization', constraints: false });
  models.AdminAuditLog.belongsTo(models.User, { foreignKey: 'admin_user_id', as: 'admin', constraints: false });
}

// Relaciones de PasswordResetToken
if (models.PasswordResetToken) {
  models.PasswordResetToken.belongsTo(models.User, { foreignKey: 'user_id', as: 'user', constraints: false });
}

// Relaciones de ApiKey
if (models.ApiKey) {
  // No tiene relaciones con otros modelos
}

// Sincronizar modelos con la base de datos
const sync = async (options = {}) => {
  try {
    await sequelize.sync(options);
    console.log('✅ Modelos sincronizados con la base de datos');
    return sequelize;
  } catch (error) {
    console.error('❌ Error al sincronizar modelos:', error);
    throw error;
  }
};

/**
 * Las tablas creadas por sync() antes de fijar el charset tomaron el de la base del hosting
 * (puede no ser utf8mb4): ahí un emoji o un texto en japonés hace fallar el INSERT.
 * Se convierten una sola vez; si ya están en utf8mb4 no se toca nada.
 * @param {Array} tableModels - Modelos de las tablas creadas con sync()
 */
const convertToUtf8mb4 = async (tableModels) => {
  if (sequelize.getDialect() !== 'mysql') return;
  const names = tableModels.filter(Boolean).map(model => model.getTableName());
  const rows = await sequelize.query(
    `SELECT TABLE_NAME AS name, TABLE_COLLATION AS collation FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (:names)`,
    { replacements: { names }, type: Sequelize.QueryTypes.SELECT }
  );
  for (const { name, collation } of rows) {
    if (String(collation || '').startsWith('utf8mb4')) continue;
    try {
      await sequelize.query(`ALTER TABLE \`${name}\` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      console.log(`✅ Tabla ${name}: ${collation} -> utf8mb4`);
    } catch (error) {
      console.error(`⚠️ No se pudo convertir ${name} a utf8mb4: ${error.message}`);
    }
  }
};

/**
 * Aplica los cambios de esquema que el código necesita y que una base existente puede no tener
 * (equivale a migrations/002 a 014). Es idempotente: si ya están, no hace nada.
 * Así basta con subir el código al hosting, sin correr SQL a mano.
 */
const ensureSchema = async () => {
  const queryInterface = sequelize.getQueryInterface();
  const messageColumns = await queryInterface.describeTable('messages');

  // Tipos de mensaje: se suma 'poll' (encuestas). describeTable devuelve "ENUM('text',...)"
  if (sequelize.getDialect() === 'mysql' && messageColumns.message_type) {
    const { MESSAGE_TYPES } = require('./Message');
    const current = String(messageColumns.message_type.type || '').toLowerCase();
    const missing = MESSAGE_TYPES.filter(type => !current.includes(`'${type}'`));
    if (missing.length) {
      await queryInterface.changeColumn('messages', 'message_type', {
        type: Sequelize.DataTypes.ENUM(...MESSAGE_TYPES),
        allowNull: false,
        defaultValue: 'text',
      });
      console.log(`✅ Columna messages.message_type ampliada (${missing.join(', ')})`);
    }
  }

  if (!messageColumns.transcription_segments) {
    await queryInterface.addColumn('messages', 'transcription_segments', {
      type: Sequelize.DataTypes.JSON,
      allowNull: true,
      defaultValue: null,
    });
    console.log('✅ Columna messages.transcription_segments creada');
  }

  if (!messageColumns.reply_to_message_id) {
    await queryInterface.addColumn('messages', 'reply_to_message_id', {
      type: Sequelize.DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
      after: 'audio_transcription_language_id',
    });
    await queryInterface.addIndex('messages', ['reply_to_message_id'], {
      name: 'idx_reply_to_message_id',
    });

    // Antes no se podía editar desde la app, pero guardar la traducción marcaba el
    // mensaje como editado: esas marcas son falsas. Se limpian una sola vez, junto con
    // esta migración (si la columna ya existía, no se vuelve a ejecutar).
    await sequelize.query('UPDATE messages SET is_edited = FALSE WHERE is_edited = TRUE');
    console.log('✅ Columna messages.reply_to_message_id creada');
  }

  // Estados de los mensajes (enviado / entregado / visto)
  const membershipColumns = await queryInterface.describeTable('user_conversations');
  if (!membershipColumns.last_delivered_message_id) {
    await queryInterface.addColumn('user_conversations', 'last_delivered_message_id', {
      type: Sequelize.DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
      after: 'last_read_message_id',
    });
    // Los mensajes que ya existían se consideran entregados (ya estaban en el historial de cada uno)
    await sequelize.query(
      `UPDATE user_conversations uc
         JOIN conversations c ON c.id = uc.conversation_id
          SET uc.last_delivered_message_id = c.last_message_id`
    );
    console.log('✅ Columna user_conversations.last_delivered_message_id creada');
  }

  // Voz de las notas traducidas y cuentas empresariales (OCR)
  const userColumns = await queryInterface.describeTable('users');
  if (!userColumns.voice_gender) {
    await queryInterface.addColumn('users', 'voice_gender', {
      type: Sequelize.DataTypes.ENUM('female', 'male'),
      allowNull: true,
      defaultValue: null,
    });
    console.log('✅ Columna users.voice_gender creada');
  }
  if (!userColumns.account_type) {
    await queryInterface.addColumn('users', 'account_type', {
      type: Sequelize.DataTypes.ENUM('personal', 'business'),
      allowNull: false,
      defaultValue: 'personal',
    });
    console.log('✅ Columna users.account_type creada');
  }

  // Recuperar contraseña
  if (!userColumns.password_changed_at) {
    await queryInterface.addColumn('users', 'password_changed_at', {
      type: Sequelize.DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    });
    console.log('✅ Columna users.password_changed_at creada');
  }

  // Moderación: suspensión temporal de la cuenta
  if (!userColumns.suspended_until) {
    await queryInterface.addColumn('users', 'suspended_until', {
      type: Sequelize.DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    });
    console.log('✅ Columna users.suspended_until creada');
  }

  // Videollamadas: idioma de los subtítulos
  // (son los de config.livekit.subtitleLanguages: si se agregan idiomas, la columna se amplía sola)
  const subtitleColumn = {
    type: Sequelize.DataTypes.ENUM(...config.livekit.subtitleLanguages),
    allowNull: true,
    defaultValue: null,
  };
  if (!userColumns.subtitle_language) {
    await queryInterface.addColumn('users', 'subtitle_language', subtitleColumn);
    console.log('✅ Columna users.subtitle_language creada');
  } else if (sequelize.getDialect() === 'mysql') {
    // describeTable devuelve el tipo como "ENUM('es','en',...)"
    const current = String(userColumns.subtitle_language.type || '').toLowerCase();
    const missing = config.livekit.subtitleLanguages.filter(code => !current.includes(`'${code}'`));
    if (missing.length) {
      await queryInterface.changeColumn('users', 'subtitle_language', subtitleColumn);
      console.log(`✅ Columna users.subtitle_language ampliada (${missing.join(', ')})`);
    }
  }

  // Tablas nuevas: sync() solo crea la tabla si no existe (no modifica una existente)
  await models.PushSubscription.sync();
  await models.DeviceToken.sync();
  await models.MessageVoiceTranslation.sync();
  await models.PasswordResetToken.sync();

  // Panel de control: roles, planes y organizaciones
  for (const [column, definition] of [
    ['role', { type: Sequelize.DataTypes.ENUM('user', 'org_admin', 'superadmin'), allowNull: false, defaultValue: 'user' }],
    ['plan_id', { type: Sequelize.DataTypes.INTEGER, allowNull: true, defaultValue: null }],
    ['organization_id', { type: Sequelize.DataTypes.INTEGER, allowNull: true, defaultValue: null }],
  ]) {
    if (!userColumns[column]) {
      await queryInterface.addColumn('users', column, definition);
      console.log(`✅ Columna users.${column} creada`);
    }
  }
  await models.Plan.sync();
  await models.Organization.sync();
  await models.OrganizationInvitation.sync();
  await models.AdminAuditLog.sync();
  // Modo práctica de las notas de voz (migrations/009)
  await models.VoicePractice.sync();
  await models.PracticeLog.sync();
  // Sala "Aprender" (migrations/010)
  await models.LearnItem.sync();
  // Asistente de IA (migrations/011)
  await models.AiMessage.sync();
  // Encuestas de grupo (migrations/013)
  await models.Poll.sync();
  await models.PollOption.sync();
  await models.PollVote.sync();
  // Moderación: bloqueos y denuncias (migrations/014)
  await models.UserBlock.sync();
  await models.Report.sync();
  await convertToUtf8mb4([
    models.PushSubscription, models.DeviceToken, models.MessageVoiceTranslation, models.PasswordResetToken,
    models.Plan, models.Organization, models.OrganizationInvitation, models.AdminAuditLog,
    models.VoicePractice, models.PracticeLog, models.LearnItem, models.AiMessage,
    models.Poll, models.PollOption, models.PollVote, models.UserBlock, models.Report,
  ]);
  await seedPlans();
  await promoteSuperadmins();

  await syncUserLanguages();
};

/**
 * Planes iniciales (solo si la tabla está vacía). "Prueba" es el plan por defecto:
 * sin límites, para todos los usuarios mientras la app está en etapa de prueba.
 * Los límites y precios de los demás vienen del panel de control original; se editan desde el panel.
 */
const seedPlans = async () => {
  if (await models.Plan.count() > 0) return;
  await models.Plan.bulkCreate([
    {
      code: 'prueba', name: 'Prueba', price_monthly: 0, is_default: true,
      description: 'Etapa de prueba: uso libre, sin límites.',
    },
    {
      code: 'unitario', name: 'Unitario', price_monthly: 4.99,
      description: 'Uso personal: profesionales y estudiantes independientes.',
      monthly_messages: 1500, monthly_text_chars: 300000, monthly_audio_minutes: 45,
      monthly_ocr_pages: 15, monthly_storage_mb: 512,
    },
    {
      code: 'team', name: 'Team', price_monthly: 24.99,
      description: 'Uso intensivo: equipos, agencias y docentes.',
      monthly_messages: 15000, monthly_text_chars: 3000000, monthly_audio_minutes: 400,
      monthly_ocr_pages: 150, monthly_storage_mb: 5120,
    },
    {
      code: 'empresas', name: 'Empresas', price_monthly: 119.99,
      description: 'Límites corporativos, con soporte prioritario.',
      monthly_messages: 80000, monthly_text_chars: 16000000, monthly_audio_minutes: 2000,
      monthly_ocr_pages: 800, monthly_storage_mb: 51200,
    },
  ]);
  console.log('✅ Planes iniciales creados');
};

/**
 * Super administradores: los usuarios de SUPERADMIN_USERNAMES (.env, separados por coma).
 * Solo asciende; quitar a alguien de la lista no le saca el rol (eso se hace en la base).
 */
const promoteSuperadmins = async () => {
  const usernames = String(process.env.SUPERADMIN_USERNAMES || '')
    .split(',').map(name => name.trim()).filter(Boolean);
  if (usernames.length === 0) return;
  const [count] = await models.User.update(
    { role: 'superadmin' },
    { where: { username: usernames, role: { [Sequelize.Op.ne]: 'superadmin' } } }
  );
  if (count) console.log(`✅ ${count} usuario(s) con rol superadmin`);
};

/**
 * Un solo idioma por usuario: iguala native_language_id y preferred_language_id donde difieran.
 * Gana el preferido (el último que eligió en el selector de la app). Si no hay preferido,
 * se copia el nativo. Es idempotente: una vez igualados, no cambia nada.
 * @returns {Promise<number>} Usuarios corregidos
 */
const syncUserLanguages = async () => {
  const fromPreferred = `preferred_language_id IS NOT NULL
        AND (native_language_id IS NULL OR native_language_id <> preferred_language_id)`;
  const fromNative = 'preferred_language_id IS NULL AND native_language_id IS NOT NULL';

  const [[{ pending }]] = await sequelize.query(
    `SELECT COUNT(*) AS pending FROM users WHERE (${fromPreferred}) OR (${fromNative})`
  );
  if (!Number(pending)) return 0;

  await sequelize.query(`UPDATE users SET native_language_id = preferred_language_id WHERE ${fromPreferred}`);
  await sequelize.query(`UPDATE users SET preferred_language_id = native_language_id WHERE ${fromNative}`);
  console.log(`✅ Idioma unificado en ${pending} usuario(s)`);
  return Number(pending);
};

// Verificar conexión
const testConnection = async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ Conexión a la base de datos establecida correctamente');
    return true;
  } catch (error) {
    console.error('❌ Error de conexión a la base de datos:', error);
    return false;
  }
};

// Cerrar conexión
const closeConnection = async () => {
  try {
    await sequelize.close();
    console.log('✅ Conexión a la base de datos cerrada');
  } catch (error) {
    console.error('❌ Error al cerrar conexión:', error);
  }
};

module.exports = {
  sequelize,
  models,
  sync,
  ensureSchema,
  syncUserLanguages,
  testConnection,
  closeConnection,
  ...models,
};
