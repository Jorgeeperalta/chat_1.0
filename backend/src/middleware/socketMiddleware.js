/**
 * @file Middleware de Socket.io
 * @description Middleware para autenticación y manejo de eventos WebSocket
 * @author Arquitecto de Software Senior
 */

const jwt = require('jsonwebtoken');
const config = require('../config');
const logger = require('../utils/logger');
const { models } = require('../models');
const messageTranslationService = require('../services/messageTranslationService');
const storageService = require('../services/storageService');
const pushService = require('../services/pushService');
const receiptService = require('../services/receiptService');
const voicePipelineService = require('../services/voicePipelineService');
const { userRoom } = require('../utils/socketRooms');
const blockService = require('../services/blockService');
const { issuedBeforePasswordChange, suspendedUntil } = require('./authMiddleware');

// Extensión del archivo según el tipo MIME del audio grabado
const AUDIO_EXTENSIONS = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
};

/**
 * @typedef {Object} SocketWithUser
 * @property {number} userId - ID del usuario
 * @property {Object} user - Usuario
 * @property {string} sessionId - ID de la sesión
 */

/**
 * Autentica un socket usando el token JWT
 * @param {Object} socket - Socket
 * @param {Function} next - Next function
 */
const authenticateSocket = async (socket, next) => {
  try {
    // Obtener token del query string o headers
    // auth (cuerpo del handshake) es lo que manda la app; query queda solo para clientes viejos en caché
    let token = socket.handshake.auth?.token || socket.handshake.query.token || socket.handshake.headers.authorization;
    
    if (!token) {
      return next(new Error('Token de autenticación no proporcionado'));
    }

    // Eliminar prefijo 'Bearer '
    if (token.startsWith('Bearer ')) {
      token = token.substring(7);
    }

    // Verificar token
    const decoded = await new Promise((resolve, reject) => {
      jwt.verify(token, config.jwt.secret, {
        algorithms: [config.jwt.algorithm],
        issuer: config.jwt.issuer,
      }, (error, decoded) => {
        if (error) reject(error);
        else resolve(decoded);
      });
    });

    // Verificar que el usuario existe
    const user = await models.User.findByPk(decoded.userId, {
      attributes: { exclude: ['password_hash'] },
    });

    if (!user || !user.is_active) {
      return next(new Error('Usuario no válido'));
    }
    if (suspendedUntil(user)) return next(new Error('Cuenta suspendida'));
    if (issuedBeforePasswordChange(user, decoded)) {
      return next(new Error('La sesión se cerró porque cambió la contraseña'));
    }

    // Guardar información en el socket
    socket.userId = user.id;
    socket.user = user.toJSON();
    socket.sessionId = socket.handshake.query.sessionId || null;

    // Guardar sesión de usuario
    if (socket.sessionId) {
      await models.UserSession.upsertSession(
        user.id,
        socket.sessionId,
        {
          ipAddress: socket.handshake.address,
          userAgent: socket.handshake.headers['user-agent'],
          socketId: socket.id,
        }
      );
    }

    logger.info(`✅ Socket autenticado: ${socket.id} (User: ${user.id})`);
    next();
  } catch (error) {
    logger.error(`❌ Error de autenticación en socket: ${error.message}`);
    next(new Error('Token de autenticación inválido'));
  }
};

/**
 * Maneja el evento 'join' (unirse a una conversación)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del evento
 */
const handleJoin = async (socket, data, acknowledge) => {
  let joinAcknowledged = false;
  try {
    const { conversationId } = data;

    if (!conversationId) {
      throw new Error('conversationId es requerido');
    }

    // Verificar que el usuario es miembro de la conversación
    const isMember = await models.UserConversation.isMember(
      socket.userId,
      conversationId
    );

    if (!isMember) {
      throw new Error('No eres miembro de esta conversación');
    }

    // Unirse a la sala de Socket.io
    const conversationRoom = String(conversationId);
    await socket.join(conversationRoom);
    acknowledge?.({ success: true, conversationId });
    joinAcknowledged = true;
    logger.info(`📡 Socket ${socket.id} unido a sala ${conversationRoom}`);

    // Abrir el chat = ver sus mensajes (✓✓ azul para quien los envió).
    // Antes acá se borraba last_read_message_id, y los "no leídos" quedaban mal.
    await receiptService.markConversationRead(socket.nsp, socket.userId, conversationId);

    // Notificar a otros usuarios
    socket.to(conversationRoom).emit('user_joined', {
      userId: socket.userId,
      username: socket.user.username,
      conversationId,
    });

    // Devolver las conversaciones del usuario
    const { conversations } = await models.Conversation.findUserConversations(
      socket.userId,
      { limit: 100 }
    );

    socket.emit('joined', {
      success: true,
      conversationId,
      conversations,
    });

    logger.info(`👥 Usuario ${socket.userId} se unió a la conversación ${conversationId}`);
  } catch (error) {
    logger.error(`❌ Error al unir usuario ${socket.userId} a conversación ${data.conversationId}:`, error.message);
    if (!joinAcknowledged) {
      socket.emit('join_error', { error: error.message });
      acknowledge?.({ error: error.message });
    }
  }
};

/**
 * Maneja el evento 'leave' (abandonar una conversación)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del evento
 */
const handleLeave = async (socket, data) => {
  try {
    const { conversationId } = data;

    if (!conversationId) {
      throw new Error('conversationId es requerido');
    }

    // Salir de la sala de Socket.io
    const conversationRoom = String(conversationId);
    socket.leave(conversationRoom);

    // Notificar a otros usuarios
    socket.to(conversationRoom).emit('user_left', {
      userId: socket.userId,
      username: socket.user.username,
      conversationId,
    });

    logger.info(`👋 Usuario ${socket.userId} abandonó la conversación ${conversationId}`);
  } catch (error) {
    logger.error(`❌ Error al abandonar conversación ${data.conversationId}:`, error.message);
  }
};

/**
 * Maneja el evento 'text_message' (mensaje de texto)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del mensaje
 * @param {Object} io - Instancia de Socket.io
 */
const handleTextMessage = async (socket, data, io, acknowledge) => {
  try {
    const { conversationId, content, languageCode, clientMessageId, replyToMessageId } = data;

    if (!conversationId || !content) {
      throw new Error('conversationId y content son requeridos');
    }

    // Verificar que el usuario es miembro de la conversación
    const isMember = await models.UserConversation.isMember(
      socket.userId,
      conversationId
    );

    if (!isMember) {
      throw new Error('No eres miembro de esta conversación');
    }

    // Chat privado con alguien bloqueado (en cualquier dirección): no se envía
    await blockService.assertCanContact(conversationId, socket.userId);

    const replyTo = await models.Message.resolveReplyTo(replyToMessageId, conversationId);

    // Obtener el idioma nativo del usuario
    const user = await models.User.findByPk(socket.userId, {
      include: [{ model: models.Language, as: 'nativeLanguage' }],
    });

    const originalLanguageCode = languageCode || (user?.nativeLanguage?.code || 'es');
    const originalLanguage = await models.Language.findByCode(originalLanguageCode);

    // Crear el mensaje
    const message = await models.Message.createTextMessage({
      conversationId,
      senderId: socket.userId,
      content,
      originalLanguageId: originalLanguage?.id,
      replyToMessageId: replyTo,
      translationStatus: 'pending',
    });

    // Obtener los participantes de la conversación
    const participants = await models.UserConversation.findAll({
      where: { conversation_id: conversationId },
      include: [
        {
          model: models.User,
          as: 'user',
          attributes: ['id', 'username', 'preferred_language_id', 'native_language_id'],
        },
      ],
    });

    const fullMessage = await models.Message.findByIdWithDetails(message.id);
    for (const participant of participants) {
      if (participant.user.id !== socket.userId) {
        await models.UserConversation.incrementUnreadCount(participant.user.id, conversationId);
      }
    }

    io.to(String(conversationId)).emit('new_text_message', {
      message: fullMessage,
      clientMessageId,
      sender: {
        id: socket.userId,
        username: socket.user.username,
        avatar: socket.user.avatar_url,
      },
      conversationId,
    });
    socket.emit('message_sent', { success: true, messageId: message.id, clientMessageId, conversationId });
    acknowledge?.({ success: true, messageId: message.id, clientMessageId });
    receiptService.onNewMessageInBackground({ io, message });
    pushService.notifyNewMessageInBackground({ io, message });

    logger.info(`💬 Mensaje de texto enviado por ${socket.userId} en ${conversationId}`);

    // Traducir una vez por idioma y entregar a cada receptor la traducción a su idioma
    await messageTranslationService.translateForParticipants({
      message,
      content,
      sourceLanguage: originalLanguage,
      participants,
      senderId: socket.userId,
      io,
    });

  } catch (error) {
    logger.error(`❌ Error al procesar mensaje de texto: ${error.message}`);
    socket.emit('message_error', { error: error.message, code: error.code });
    acknowledge?.({ error: error.message, code: error.code });
  }
};

/**
 * Maneja el evento 'audio_message' (mensaje de audio)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del mensaje
 * @param {Object} io - Instancia de Socket.io
 */
const handleAudioMessage = async (socket, data, io, acknowledge) => {
  try {
    const { conversationId, audioBase64, duration, languageCode, clientMessageId, replyToMessageId } = data;

    if (!conversationId || !audioBase64) {
      throw new Error('conversationId y audioBase64 son requeridos');
    }

    // Verificar que el usuario es miembro de la conversación
    const isMember = await models.UserConversation.isMember(
      socket.userId,
      conversationId
    );

    if (!isMember) {
      throw new Error('No eres miembro de esta conversación');
    }

    // Chat privado con alguien bloqueado (en cualquier dirección): no se envía
    await blockService.assertCanContact(conversationId, socket.userId);

    const replyTo = await models.Message.resolveReplyTo(replyToMessageId, conversationId);

    // Decodificar el audio base64
    const audioBuffer = Buffer.from(audioBase64, 'base64');
    if (audioBuffer.length === 0) {
      throw new Error('El audio está vacío');
    }

    // Los navegadores envían p. ej. "audio/webm;codecs=opus": se valida el tipo base
    const mimeType = String(data.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
    const extension = AUDIO_EXTENSIONS[mimeType] || 'webm';

    // Guardar el archivo de audio
    const audioFile = await storageService.saveAudioFile(
      audioBuffer,
      `audio_${Date.now()}.${extension}`,
      mimeType
    );

    // La transcripción, traducción y voz traducida llegan después (voicePipelineService)
    const transcriptionLanguage = await models.Language.findByCode(languageCode || 'es');
    const durationSeconds = Math.max(0, Math.round(Number(duration) || 0));

    // Crear el mensaje
    const message = await models.Message.createAudioMessage({
      conversationId,
      senderId: socket.userId,
      audioUrl: audioFile.url,
      audioDuration: durationSeconds,
      audioTranscription: null,
      audioTranscriptionLanguageId: transcriptionLanguage?.id,
      originalLanguageId: transcriptionLanguage?.id,
      replyToMessageId: replyTo,
      ...(voicePipelineService.isEnabled() && { translationStatus: 'pending' }),
    });

    // Obtener los participantes
    const participants = await models.UserConversation.findAll({
      where: { conversation_id: conversationId },
      include: [
        {
          model: models.User,
          as: 'user',
          attributes: ['id', 'username'],
        },
      ],
    });

    // Obtener el mensaje con detalles
    const fullMessage = await models.Message.findByIdWithDetails(message.id);

    // Incrementar contador de no leídos
    for (const participant of participants) {
      if (participant.user.id !== socket.userId) {
        await models.UserConversation.incrementUnreadCount(
          participant.user.id,
          conversationId
        );
      }
    }

    // Enviar mensaje a todos los participantes
    io.to(String(conversationId)).emit('new_audio_message', {
      message: fullMessage,
      clientMessageId,
      sender: {
        id: socket.userId,
        username: socket.user.username,
        avatar: socket.user.avatar_url,
      },
      conversationId,
    });

    // Confirmar al remitente
    socket.emit('message_sent', {
      success: true,
      messageId: message.id,
      clientMessageId,
      conversationId,
      audioUrl: audioFile.url,
    });
    acknowledge?.({ success: true, messageId: message.id, clientMessageId, audioUrl: audioFile.url });
    receiptService.onNewMessageInBackground({ io, message });
    pushService.notifyNewMessageInBackground({ io, message });
    voicePipelineService.processInBackground({
      message,
      audioBuffer,
      mimeType,
      fileName: `audio.${extension}`,
      io,
    });

    logger.info(`🎤 Mensaje de audio enviado por ${socket.userId} en ${conversationId}`);
  } catch (error) {
    logger.error(`❌ Error al procesar mensaje de audio: ${error.message}`);
    socket.emit('message_error', { error: error.message, code: error.code });
    acknowledge?.({ error: error.message, code: error.code });
  }
};

/**
 * Maneja el evento 'message_read' (mensaje leído)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del evento
 * @param {Object} io - Instancia de Socket.io
 */
const handleMessageRead = async (socket, data, io) => {
  try {
    const { conversationId, messageId } = data;

    if (!conversationId || !messageId) {
      throw new Error('conversationId y messageId son requeridos');
    }

    // Verificar que el usuario es miembro de la conversación
    const isMember = await models.UserConversation.isMember(
      socket.userId,
      conversationId
    );

    if (!isMember) {
      throw new Error('No eres miembro de esta conversación');
    }

    // El mensaje debe pertenecer a la conversación indicada
    const message = await models.Message.findByPk(messageId);
    if (!message || String(message.conversation_id) !== String(conversationId)) {
      throw new Error('El mensaje no pertenece a esta conversación');
    }

    // Actualizar el último mensaje leído (y avisar el ✓✓ azul)
    await receiptService.markRead(io, socket.userId, conversationId, message.id);

    // Marcar el mensaje como leído
    await models.Message.markAsRead(messageId);

    // Notificar al remitente en su sala personal (no confundir con la sala de una conversación)
    if (message.sender_id !== socket.userId) {
      io.to(userRoom(message.sender_id)).emit('message_read_receipt', {
        messageId,
        conversationId,
        readerId: socket.userId,
        readerUsername: socket.user.username,
      });
    }

    logger.info(`👀 Mensaje ${messageId} marcado como leído por ${socket.userId}`);
  } catch (error) {
    logger.error(`❌ Error al marcar mensaje como leído:`, error.message);
  }
};

/**
 * Maneja el evento 'message_delivered' (mensaje entregado)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del evento
 */
const handleMessageDelivered = async (socket, data, io) => {
  try {
    const { messageId } = data;

    if (!messageId) {
      throw new Error('messageId es requerido');
    }

    const message = await models.Message.findByPk(messageId, { attributes: ['id', 'conversation_id'] });
    if (!message) throw new Error('Mensaje no encontrado');
    if (!(await models.UserConversation.isMember(socket.userId, message.conversation_id))) {
      throw new Error('No sos integrante de la conversación');
    }

    await models.Message.markAsDelivered(messageId);
    await receiptService.markDelivered(io, socket.userId, message.conversation_id, message.id);

    logger.info(`✅ Mensaje ${messageId} marcado como entregado`);
  } catch (error) {
    logger.error(`❌ Error al marcar mensaje como entregado:`, error.message);
  }
};

/**
 * Avisa el estado de un usuario a todos sus contactos (quienes comparten alguna
 * conversación con él), en su sala personal: les llega aunque no tengan ese chat abierto.
 * @param {Object} io - Instancia de Socket.io
 * @param {number} userId - Usuario cuyo estado cambió
 * @param {string} status - online | offline | away | busy
 * @param {Date} [lastSeenAt]
 */
const broadcastUserStatus = async (io, userId, status, lastSeenAt = new Date()) => {
  const contactIds = await models.UserConversation.findContactIds(userId);

  const payload = { userId, status, lastSeenAt: lastSeenAt.toISOString() };
  for (const contactId of contactIds) {
    io.to(userRoom(contactId)).emit('user_status_changed', payload);
  }
};

/**
 * Maneja una conexión nueva: el usuario pasa a estar en línea
 * @param {Object} socket - Socket autenticado
 * @param {Object} io - Instancia de Socket.io
 */
const handleConnect = async (socket, io) => {
  try {
    const lastSeenAt = new Date();
    await models.User.update(
      { status: 'online', last_seen_at: lastSeenAt },
      { where: { id: socket.userId } }
    );
    await broadcastUserStatus(io, socket.userId, 'online', lastSeenAt);

    // Con la app abierta le llegan los mensajes que tenía pendientes (✓✓ para quien los envió)
    await receiptService.markAllDeliveredOnConnect(io, socket.userId);
  } catch (error) {
    logger.error(`❌ Error al marcar en línea al usuario ${socket.userId}: ${error.message}`);
  }
};

/**
 * La app volvió a primer plano: si tiene un chat abierto, ya vio lo que llegó mientras tanto
 * @param {Object} socket - Socket
 * @param {Object} io - Instancia de Socket.io
 */
const handleVisible = async (socket, io) => {
  try {
    // Las salas de conversación se llaman con su ID numérico (las demás: el ID del socket y user:N)
    const conversationIds = [...socket.rooms].filter(room => /^\d+$/.test(room));
    for (const conversationId of conversationIds) {
      await receiptService.markConversationRead(io, socket.userId, conversationId);
    }
  } catch (error) {
    logger.error(`❌ Error al marcar mensajes vistos: ${error.message}`);
  }
};

/**
 * Maneja el evento 'disconnect' (desconexión del socket)
 * @param {Object} socket - Socket
 * @param {Object} io - Instancia de Socket.io
 */
const handleDisconnect = async (socket, io) => {
  try {
    logger.info(`⚡ Socket desconectado: ${socket.id} (User: ${socket.userId || 'N/A'})`);

    if (socket.userId) {
      // Eliminar la sesión
      if (socket.sessionId) {
        await models.UserSession.expireSession(socket.sessionId);
      }

      // Si le queda otra pestaña/dispositivo conectado, sigue en línea
      const remaining = await io.in(userRoom(socket.userId)).fetchSockets();
      if (remaining.length > 0) return;

      const lastSeenAt = new Date();
      await models.User.update(
        { status: 'offline', last_seen_at: lastSeenAt },
        { where: { id: socket.userId } }
      );
      await broadcastUserStatus(io, socket.userId, 'offline', lastSeenAt);
    }
  } catch (error) {
    logger.error(`❌ Error al manejar desconexión: ${error.message}`, {
      stack: error.stack,
      socketId: socket.id,
      userId: socket.userId,
    });
  }
};

/**
 * Maneja el evento 'user_status_changed' (cambio de estado del usuario)
 * @param {Object} socket - Socket
 * @param {Object} data - Datos del evento
 * @param {Object} io - Instancia de Socket.io
 */
const handleUserStatusChanged = async (socket, data, io) => {
  try {
    const { status } = data;

    if (!status) {
      throw new Error('status es requerido');
    }

    // Validar status
    const validStatuses = ['online', 'offline', 'away', 'busy'];
    if (!validStatuses.includes(status)) {
      throw new Error('Estado inválido');
    }

    // Actualizar estado del usuario
    const lastSeenAt = new Date();
    await models.User.update(
      { status, last_seen_at: lastSeenAt },
      { where: { id: socket.userId } }
    );

    // Notificar a todos los contactos
    await broadcastUserStatus(io, socket.userId, status, lastSeenAt);

    logger.info(`🔄 Usuario ${socket.userId} cambió estado a ${status}`);
  } catch (error) {
    logger.error(`❌ Error al cambiar estado del usuario:`, error.message);
    socket.emit('status_change_error', { error: error.message });
  }
};

/**
 * Obtiene los usuarios online de una conversación
 * @param {number} conversationId - ID de la conversación
 * @returns {Promise<number[]>} Array de IDs de usuarios online
 */
const getOnlineUsersInConversation = async (conversationId) => {
  const participants = await models.UserConversation.findAll({
    where: { conversation_id: conversationId },
    include: [
      {
        model: models.User,
        as: 'user',
        attributes: ['id', 'status'],
      },
    ],
  });

  return participants
    .filter(p => p.user.status === 'online')
    .map(p => p.user.id);
};

module.exports = {
  authenticateSocket,
  handleConnect,
  handleJoin,
  handleLeave,
  handleTextMessage,
  handleAudioMessage,
  handleMessageRead,
  handleMessageDelivered,
  handleVisible,
  handleDisconnect,
  handleUserStatusChanged,
  getOnlineUsersInConversation,
};
