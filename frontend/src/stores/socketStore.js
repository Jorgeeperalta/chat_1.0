/**
 * @file Store de Socket.io
 * @description Maneja la conexión WebSocket con Socket.io
 * @author Arquitecto de Software Senior
 */

import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { io } from 'socket.io-client';
import { Capacitor } from '@capacitor/core';
import { App as NativeApp } from '@capacitor/app';
import { useAuthStore } from './authStore';
import { useChatStore } from './chatStore';
import { useConversationStore } from './conversationStore';
import { useCallStore } from './callStore';
import { usePollStore } from './pollStore';
import { t } from '@/i18n';
import { absolutizeUploads } from '@/utils/media';

// Envío rechazado por un bloqueo (chat privado): el motivo se muestra traducido
const MODERATION_CODES = ['blocked', 'blocked_by_you'];

/**
 * @typedef {Object} SocketState
 * @property {Object|null} socket - Instancia del socket
 * @property {boolean} isConnected - Si está conectado
 * @property {boolean} isConnecting - Si se está conectando
 * @property {string} socketId - ID del socket
 * @property {Error|null} error - Error de conexión
 * @property {Object} listeners - Escuchadores de eventos registrados
 */

export const useSocketStore = defineStore('socket', () => {
  // ============================================
  // ESTADO
  // ============================================
  
  const authStore = useAuthStore();
  const chatStore = useChatStore();
  const conversationStore = useConversationStore();
  
  const socket = ref(null);
  const isConnected = ref(false);
  const isConnecting = ref(false);
  const socketId = ref('');
  const error = ref(null);
  const listeners = ref({});
  const activeConversationId = ref(null);
  
  // ============================================
  // GETTERS
  // ============================================
  
  const getSocket = computed(() => socket.value);
  
  // ============================================
  // ACCIONES
  // ============================================
  
  /**
   * Conecta al servidor Socket.io
   */
  const connect = () => {
    if (isConnected.value || isConnecting.value) return socket.value;
    
    isConnecting.value = true;
    error.value = null;
    
    const token = authStore.getAccessToken;
    
    if (!token) {
      isConnecting.value = false;
      return null;
    }
    
    try {
      // Sin URL configurada se conecta al mismo origen de la página (producción)
      const socketUrl = import.meta.env.VITE_SOCKET_IO_URL || import.meta.env.VITE_API_BASE_URL || window.location.origin;
      const socketPath = import.meta.env.VITE_SOCKET_IO_PATH || '/socket.io';

      socket.value = io(socketUrl, {
        path: socketPath,
        reconnection: true,
        reconnectionAttempts: parseInt(import.meta.env.VITE_SOCKET_IO_RECONNECTION_ATTEMPTS) || 5,
        reconnectionDelay: parseInt(import.meta.env.VITE_SOCKET_IO_RECONNECTION_DELAY) || 1000,
        timeout: 20000,
        // polling primero y luego upgrade a websocket: funciona aunque el hosting (IIS)
        // no deje pasar WebSockets
        transports: ['polling', 'websocket'],
        // El token va en el cuerpo del handshake, no en la URL: con polling la URL queda en los
        // logs del servidor y de los proxies. Como función, en cada reconexión toma el token vigente.
        auth: (callback) => callback({ token: authStore.getAccessToken || token }),
      });
      
      // App de Android: las rutas /uploads de cada evento pasan a la dirección del servidor
      // (antes que cualquier otro escuchador)
      socket.value.prependAny?.((event, ...args) => args.forEach(arg => absolutizeUploads(arg)));

      // Configurar escuchadores
      setupEventListeners();
      return socket.value;
      
    } catch (err) {
      error.value = err;
      isConnecting.value = false;
      console.error('Error al crear socket:', err);
    }
  };

  const ensureConnected = async (timeoutMs = 10000) => {
    if (isConnected.value) return;

    const activeSocket = socket.value || connect();
    if (!activeSocket) {
      throw new Error(t('errors.notLoggedIn'));
    }
    if (isConnected.value) return;

    await new Promise((resolve, reject) => {
      let timeout;
      const cleanup = () => {
        clearTimeout(timeout);
        activeSocket.off('connect', handleConnect);
        activeSocket.off('connect_error', handleError);
      };
      const handleConnect = () => {
        cleanup();
        resolve();
      };
      const handleError = (error) => {
        cleanup();
        reject(error);
      };

      activeSocket.once('connect', handleConnect);
      activeSocket.once('connect_error', handleError);
      timeout = setTimeout(() => {
        cleanup();
        reject(new Error(t('errors.cannotConnect')));
      }, timeoutMs);

      if (isConnected.value) handleConnect();
    });
  };

  /**
   * Configura los escuchadores de eventos del socket
   */
  const setupEventListeners = () => {
    if (!socket.value) return;
    
    // Evento: conexión establecida
    socket.value.on('connect', () => {
      isConnected.value = true;
      socketId.value = socket.value.id;
      isConnecting.value = false;
      console.log(`✅ Socket conectado: ${socket.value.id}`);
      sendVisibility();
      if (activeConversationId.value !== null) {
        socket.value.emit('join', { conversationId: activeConversationId.value });
      }
    });
    
    // Evento: conexión perdida
    socket.value.on('disconnect', () => {
      isConnected.value = false;
      socketId.value = '';
      console.log('⚡ Socket desconectado');
    });
    
    // Evento: error de conexión
    socket.value.on('connect_error', (err) => {
      isConnected.value = false;
      isConnecting.value = false;
      error.value = err;
      console.error('❌ Error de conexión:', err);
    });
    
    // Evento: error
    socket.value.on('error', (err) => {
      error.value = err;
      console.error('❌ Error en socket:', err);
    });
    
    // Evento: nuevo mensaje de texto
    socket.value.on('new_text_message', (data) => {
      chatStore.addTextMessage(data);
      conversationStore.handleNewMessage(data.conversationId, data.message);
    });

    socket.value.on('message_translation_updated', (data) => {
      chatStore.updateMessageTranslation(data);
    });

    // Notas de voz: transcripción (para todos) y traducción hablada (para cada receptor)
    // Videollamada entrante (si ya estás en esa llamada, no se muestra el aviso)
    socket.value.on('call_started', (data) => {
      if (window.location.pathname === `/call/${data.conversationId}`) return;
      useCallStore().receiveInvite(data);
    });

    // El timbre se corta en todos lados: quien llama cortó o nadie atendió
    socket.value.on('call_ended', (data) => useCallStore().handleCallEnded(data));
    // La atendí o rechacé en otro dispositivo
    socket.value.on('call_dismissed', (data) => useCallStore().handleCallDismissed(data));
    // Alguien rechazó mi llamada
    socket.value.on('call_declined', (data) => useCallStore().handleCallDeclined(data));

    socket.value.on('message_transcribed', (data) => {
      chatStore.applyTranscription(data);
    });
    socket.value.on('voice_translation_ready', (data) => {
      chatStore.applyVoiceTranslation(data);
    });
    
    // Evento: nuevo mensaje de audio
    socket.value.on('new_audio_message', (data) => {
      chatStore.addAudioMessage(data);
      conversationStore.handleNewMessage(data.conversationId, data.message);
    });
    
    // Evento: nueva foto, video o documento
    socket.value.on('new_attachment_message', (data) => {
      chatStore.addTextMessage(data);
      conversationStore.handleNewMessage(data.conversationId, data.message);
    });

    // Evento: votaron o se cerró una encuesta (solo totales, nunca quién votó)
    socket.value.on('poll_updated', (data) => {
      usePollStore().applyUpdate(data);
    });

    // Evento: un mensaje fue editado
    socket.value.on('message_updated', (data) => {
      chatStore.applyMessageUpdate(data.message);
      conversationStore.handleMessageChanged(data.conversationId, data.message);
    });

    // Evento: un mensaje fue eliminado
    socket.value.on('message_deleted', (data) => {
      chatStore.applyMessageDeleted(data.messageId);
      conversationStore.handleMessageChanged(data.conversationId, { id: data.messageId, is_deleted: true, content: null });
    });

    // Evento: alguien me agregó a un grupo nuevo
    socket.value.on('conversation_created', (data) => {
      conversationStore.addConversation(data.conversation);
    });

    // Evento: el administrador agregó o quitó integrantes del grupo
    socket.value.on('participants_updated', (data) => {
      conversationStore.applyParticipants(data.conversation);
    });

    // Evento: un contacto (o yo, desde otro dispositivo) cambió la foto de perfil
    socket.value.on('user_profile_updated', (data) => {
      conversationStore.handleUserProfileUpdated(data);
      chatStore.applySenderAvatar(data);
      if (Number(data.userId) === Number(authStore.user?.id)) authStore.setAvatarUrl(data.avatar_url);
    });

    // Evento: me eliminaron de un grupo
    socket.value.on('removed_from_conversation', (data) => {
      conversationStore.removeConversation(data.conversationId);
    });

    // Evento: usuario se unió a la conversación
    socket.value.on('user_joined', (data) => {
      conversationStore.handleUserJoined(data);
    });
    
    // Evento: usuario abandonó la conversación
    socket.value.on('user_left', (data) => {
      conversationStore.handleUserLeft(data);
    });
    
    // Evento: usuario está escribiendo
    socket.value.on('user_typing', (data) => {
      chatStore.handleUserTyping(data);
    });
    
    // Evento: mensaje leído
    // Evento: a alguien le llegaron o vio mensajes (✓✓ / ✓✓ azul)
    socket.value.on('receipts_updated', (data) => {
      chatStore.applyReceipt(data);
    });

    // Evento: el usuario leyó un chat (en este u otro dispositivo): limpia su contador y badge
    socket.value.on('conversation_read', (data) => {
      conversationStore.handleConversationRead(data);
    });

    socket.value.on('message_read_receipt', (data) => {
      chatStore.handleMessageRead(data);
    });
    
    // Evento: estado de usuario cambió
    socket.value.on('user_status_changed', (data) => {
      conversationStore.handleUserStatusChanged(data);
    });
    
    // Evento: acuse de recibido del join
    socket.value.on('joined', (data) => {
      console.log('✅ usuario se unió a las conversaciones:', data);
      conversationStore.setConversations(data.conversations);
    });
    
    // Evento: error al unirse
    socket.value.on('join_error', (data) => {
      console.error('❌ Error al unirse:', data.error);
    });
    
    // Evento: mensaje enviado (confirmación)
    socket.value.on('message_sent', (data) => {
      chatStore.handleMessageSent(data);
    });
    
    // Evento: error en mensaje
    socket.value.on('message_error', (data) => {
      console.error('❌ Error en mensaje:', data.error);
    });
  };

  /**
   * Desconecta del servidor Socket.io
   */
  /**
   * Avisa al servidor si la app está a la vista. Con la app en segundo plano o la
   * pantalla bloqueada, los mensajes nuevos llegan como notificación push (con sonido y vibración).
   */
  const sendVisibility = (visible = document.visibilityState === 'visible') => {
    socket.value?.emit('visibility', { visible });
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => sendVisibility());
  }
  // App de Android: el aviso nativo de primer/segundo plano es más confiable que el del WebView
  // (si el servidor cree que la app sigue a la vista, no manda la notificación)
  if (Capacitor.isNativePlatform()) {
    NativeApp.addListener('appStateChange', ({ isActive }) => sendVisibility(isActive));
  }

  const disconnect = () => {
    if (socket.value) {
      socket.value.disconnect();
      socket.value = null;
      isConnected.value = false;
      socketId.value = '';
      listeners.value = {};
      console.log('🔌 Socket desconectado manualmente');
    }
  };

  /**
   * Reconecta al servidor
   */
  const reconnect = () => {
    disconnect();
    connect();
  };

  /**
   * Une el usuario a una conversación
   * @param {number} conversationId - ID de la conversación
   * @returns {Promise<void>}
   */
  const joinConversation = async (conversationId) => {
    await ensureConnected();
    const normalizedId = String(conversationId);
    if (activeConversationId.value && activeConversationId.value !== normalizedId) {
      socket.value.emit('leave', { conversationId: activeConversationId.value });
    }
    activeConversationId.value = normalizedId;

    const activeSocket = socket.value;
    await new Promise((resolve, reject) => {
      let timeout;
      const cleanup = () => {
        clearTimeout(timeout);
      };
      timeout = setTimeout(() => {
        cleanup();
        activeConversationId.value = null;
        reject(new Error(t('errors.joinNotConfirmed')));
      }, 10000);
      activeSocket.emit('join', { conversationId: normalizedId }, (response) => {
        cleanup();
        if (response?.error) {
          activeConversationId.value = null;
          reject(new Error(response.error));
          return;
        }
        resolve(response);
      });
    });
  };

  /**
   * Abandona una conversación
   * @param {number} conversationId - ID de la conversación
   */
  const leaveConversation = (conversationId) => {
    if (socket.value && isConnected.value) {
      socket.value.emit('leave', { conversationId });
    }
    if (String(activeConversationId.value) === String(conversationId)) {
      activeConversationId.value = null;
    }
  };

  /**
   * Envía un mensaje de texto
   * @param {Object} messageData - Datos del mensaje
   * @returns {Promise<void>}
   */
  const sendTextMessage = async (messageData) => {
    await ensureConnected();
    return new Promise((resolve, reject) => {
      socket.value.timeout(15000).emit('text_message', messageData, (timeoutError, response) => {
        if (timeoutError) return reject(new Error(t('errors.sendNotConfirmed')));
        if (response?.error) return reject(new Error(MODERATION_CODES.includes(response.code) ? t(`moderation.errors.${response.code}`) : response.error));
        resolve(response);
      });
    });
  };

  /**
   * Envía un mensaje de audio
   * @param {Object} messageData - Datos del mensaje
   * @returns {Promise<void>}
   */
  const sendAudioMessage = async (messageData) => {
    await ensureConnected();
    return new Promise((resolve, reject) => {
      // Más margen que el texto: el audio viaja en base64 y puede pesar varios MB
      socket.value.timeout(60000).emit('audio_message', messageData, (timeoutError, response) => {
        if (timeoutError) return reject(new Error(t('errors.audioNotConfirmed')));
        if (response?.error) return reject(new Error(MODERATION_CODES.includes(response.code) ? t(`moderation.errors.${response.code}`) : response.error));
        resolve(response);
      });
    });
  };

  /**
   * Envía el estado de escritura
   * @param {Object} data - Datos de escritura
   */
  const sendTyping = (data) => {
    if (socket.value && isConnected.value) {
      socket.value.emit('typing', data);
    }
  };

  /**
   * Envía acuse de lectura de mensaje
   * @param {Object} data - Datos del mensaje
   */
  const sendMessageRead = (data) => {
    if (socket.value && isConnected.value) {
      socket.value.emit('message_read', data);
    }
  };

  /**
   * Envía cambio de estado del usuario
   * @param {string} status - Nuevo estado
   */
  const sendStatusChange = (status) => {
    if (socket.value && isConnected.value) {
      socket.value.emit('user_status_changed', { status });
    }
  };

  /**
   * Registra un escuchador de evento personalizado
   * @param {string} event - Nombre del evento
   * @param {Function} callback - Función de callback
   */
  const on = (event, callback) => {
    if (!socket.value) {
      connect();
    }
    
    if (socket.value) {
      socket.value.on(event, callback);
      listeners.value[event] = callback;
    }
  };

  /**
   * Elimina un escuchador de evento
   * @param {string} event - Nombre del evento
   */
  const off = (event) => {
    if (socket.value && listeners.value[event]) {
      socket.value.off(event, listeners.value[event]);
      delete listeners.value[event];
    }
  };

  /**
   * Verifica si está conectado
   * @returns {boolean}
   */
  const checkConnection = () => {
    return isConnected.value;
  };

  return {
    // Estado
    socket,
    isConnected,
    isConnecting,
    socketId,
    error,
    activeConversationId,
    
    // Getters
    getSocket,
    
    // Acciones
    connect,
    disconnect,
    reconnect,
    ensureConnected,
    setupEventListeners,
    joinConversation,
    leaveConversation,
    sendTextMessage,
    sendAudioMessage,
    sendTyping,
    sendMessageRead,
    sendStatusChange,
    on,
    off,
    checkConnection,
  };
});
