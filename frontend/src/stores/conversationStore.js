/**
 * @file Store de Conversaciones
 * @description Maneja el estado de las conversaciones
 * @author Arquitecto de Software Senior
 */

import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import api from '@/services/api';
import { closeConversationNotifications, setUnreadBadge } from '@/services/pushNotifications';
import { useAuthStore } from './authStore';
import { useUserStore } from './userStore';

/**
 * @typedef {Object} Conversation
 * @property {number} id - ID de la conversación
 * @property {string} name - Nombre de la conversación
 * @property {string} type - Tipo ('private', 'group')
 * @property {number} created_by - ID del creador
 * @property {string} description - Descripción
 * @property {string} avatar_url - URL del avatar
 * @property {boolean} is_archived - Si está archivada
 * @property {Date} last_message_at - Fecha del último mensaje
 * @property {Object} lastMessage - Último mensaje
 * @property {Object} creator - Creador de la conversación
 * @property {Object[]} users - Participantes
 * @property {number} unread_count - Cantidad de mensajes no leídos
 * @property {boolean} is_muted - Si está silenciada
 * @property {boolean} is_pinned - Si está fijada
 */

/**
 * @typedef {Object} ConversationState
 * @property {Conversation[]} conversations - Lista de conversaciones
 * @property {Conversation|null} currentConversation - Conversación actual
 * @property {Object} conversationsById - Conversaciones indexadas por ID
 * @property {boolean} isLoading - Si se está cargando
 * @property {Error|null} error - Error
 */

export const useConversationStore = defineStore('conversation', () => {
  // ============================================
  // ESTADO
  // ============================================
  
  const authStore = useAuthStore();
  const userStore = useUserStore();
  
  const conversations = ref([]);
  const currentConversation = ref(null);
  const conversationsById = ref({});
  const isLoading = ref(false);
  const error = ref(null);
  
  // ============================================
  // GETTERS
  // ============================================
  
  const getConversationById = computed(() => (id) => conversationsById.value[id]);

  /**
   * Datos de la relación usuario-conversación del usuario actual
   * (el backend los devuelve en users[].UserConversation)
   * @param {Conversation} conversation - Conversación
   * @returns {Object}
   */
  const getMembership = (conversation) => {
    const me = conversation?.users?.find(u => Number(u.id) === Number(authStore.user?.id));
    return me?.UserConversation || {};
  };

  const isConversationPinned = (conversation) => {
    return Boolean(conversation?.is_pinned ?? getMembership(conversation).is_pinned);
  };

  const isConversationMuted = (conversation) => {
    return Boolean(conversation?.is_muted ?? getMembership(conversation).is_muted);
  };

  const isPinned = (conversationId) => isConversationPinned(conversationsById.value[conversationId]);
  const isMuted = (conversationId) => isConversationMuted(conversationsById.value[conversationId]);

  /**
   * Obtiene el otro participante de una conversación privada
   * @param {Conversation} conversation - Conversación
   * @returns {Object|null}
   */
  const getOtherUser = (conversation) => {
    return conversation?.users?.find(u => Number(u.id) !== Number(authStore.user?.id)) || null;
  };

  const sortedConversations = computed(() => {
    return [...conversations.value].sort((a, b) => {
      // Primero las fijadas
      const aPinned = isConversationPinned(a);
      const bPinned = isConversationPinned(b);
      if (aPinned && !bPinned) return -1;
      if (!aPinned && bPinned) return 1;
      
      // Luego por fecha del último mensaje (descendente)
      const aDate = a.last_message_at || a.created_at || new Date(0);
      const bDate = b.last_message_at || b.created_at || new Date(0);
      
      return new Date(bDate) - new Date(aDate);
    });
  });
  
  const unreadConversations = computed(() => {
    return conversations.value.filter(c => c.unread_count > 0);
  });
  
  const unreadCount = computed(() => {
    return conversations.value.reduce((sum, c) => sum + (c.unread_count || 0), 0);
  });

  // Número del ícono de la app = total sin leer (se borra al llegar a 0)
  watch(unreadCount, (count) => setUnreadBadge(count), { immediate: true });
  
  const archivedConversations = computed(() => {
    return conversations.value.filter(c => c.is_archived);
  });
  
  const activeConversations = computed(() => {
    return conversations.value.filter(c => !c.is_archived);
  });
  
  const privateConversations = computed(() => {
    return conversations.value.filter(c => c.type === 'private');
  });
  
  const groupConversations = computed(() => {
    return conversations.value.filter(c => c.type === 'group');
  });
  
  // ============================================
  // ACCIONES
  // ============================================
  
  /**
   * Inicializa el store
   */
  const initialize = async () => {
    if (!authStore.isAuthenticated) return;
    
    try {
      isLoading.value = true;
      await fetchConversations();
      isLoading.value = false;
    } catch (err) {
      error.value = err;
      isLoading.value = false;
    }
  };

  /**
   * Obtiene las conversaciones del usuario
   * @returns {Promise<Conversation[]>}
   */
  const fetchConversations = async () => {
    try {
      isLoading.value = true;
      error.value = null;
      
      const userId = authStore.user?.id;
      if (!userId) {
        conversations.value = [];
        conversationsById.value = {};
        isLoading.value = false;
        return [];
      }
      
      const response = await api.get(`/api/users/${userId}/conversations`, {
        params: { limit: 100 },
      });
      
      const convs = response.data.conversations || [];

      // Procesar conversaciones
      setConversations(convs);

      isLoading.value = false;
      return conversations.value;
    } catch (err) {
      error.value = err;
      isLoading.value = false;
      throw err;
    }
  };

  /**
   * Establece las conversaciones
   * @param {Conversation[]} convs - Array de conversaciones
   */
  const setConversations = (convs) => {
    if (!Array.isArray(convs)) return;
    // El backend devuelve unread_count dentro de users[].UserConversation
    const normalized = convs.map(conv => ({
      ...conv,
      unread_count: conv.unread_count ?? getMembership(conv).unread_count ?? 0,
    }));
    conversations.value = normalized;
    conversationsById.value = normalized.reduce((acc, conv) => {
      acc[conv.id] = conv;
      return acc;
    }, {});
  };

  /**
   * Crea una nueva conversación
   * @param {Object} data - Datos de la conversación
   * @returns {Promise<Conversation>}
   */
  const createConversation = async (data) => {
    try {
      isLoading.value = true;
      error.value = null;
      
      const response = await api.post('/api/conversations', data);
      const newConversation = response.data.conversation;
      
      // Agregar a la lista
      conversations.value.unshift(newConversation);
      conversationsById.value[newConversation.id] = newConversation;
      
      // Establecer como conversación actual
      setCurrentConversation(newConversation);
      
      isLoading.value = false;
      return newConversation;
    } catch (err) {
      error.value = err;
      isLoading.value = false;
      throw err;
    }
  };

  /**
   * Crea una conversación privada con un usuario
   * @param {number} userId - ID del otro usuario
   * @returns {Promise<Conversation>}
   */
  const createPrivateConversation = async (userId) => {
    try {
      isLoading.value = true;
      error.value = null;
      
      // Verificar si ya existe una conversación privada
      const existing = conversations.value.find(c => {
        return c.type === 'private' &&
               c.users?.some(u => Number(u.id) === Number(userId)) &&
               c.users?.some(u => Number(u.id) === Number(authStore.user?.id));
      });
      
      if (existing) {
        setCurrentConversation(existing);
        isLoading.value = false;
        return existing;
      }
      
      const response = await api.post('/api/conversations', {
        type: 'private',
        participant_ids: [userId],
      });
      
      const newConversation = response.data.conversation;
      
      conversations.value.unshift(newConversation);
      conversationsById.value[newConversation.id] = newConversation;
      
      setCurrentConversation(newConversation);
      
      isLoading.value = false;
      return newConversation;
    } catch (err) {
      error.value = err;
      isLoading.value = false;
      throw err;
    }
  };

  /**
   * Establece la conversación actual
   * @param {Conversation} conversation - Conversación
   */
  const setCurrentConversation = (conversation) => {
    currentConversation.value = conversation;
    
    // Cargar participantes en el userStore
    if (conversation.users) {
      userStore.addUsers(conversation.users);
    }
  };

  /**
   * Limpia la conversación actual
   */
  const clearCurrentConversation = () => {
    currentConversation.value = null;
  };

  /**
   * Actualiza una conversación
   * @param {number} conversationId - ID de la conversación
   * @param {Object} updates - Actualizaciones
   */
  const updateConversation = (conversationId, updates) => {
    if (conversationsById.value[conversationId]) {
      conversationsById.value[conversationId] = {
        ...conversationsById.value[conversationId],
        ...updates,
      };
      
      // Actualizar en el array
      const index = conversations.value.findIndex(c => Number(c.id) === Number(conversationId));
      if (index !== -1) {
        conversations.value[index] = conversationsById.value[conversationId];
      }

      // Si es la conversación actual, actualizarla
      if (Number(currentConversation.value?.id) === Number(conversationId)) {
        currentConversation.value = { ...currentConversation.value, ...updates };
      }
    }
  };

  /**
   * Maneja un nuevo mensaje en una conversación
   * @param {number} conversationId - ID de la conversación
   * @param {Object} message - Mensaje
   */
  const handleNewMessage = (conversationId, message) => {
    const conversation = conversationsById.value[conversationId];
    
    if (conversation) {
      // Actualizar último mensaje
      updateConversation(conversationId, {
        last_message_id: message.id,
        last_message_at: message.created_at,
        lastMessage: message,
      });
      
      // Si no es la conversación actual, incrementar contador de no leídos
      if (Number(currentConversation.value?.id) !== Number(conversationId)) {
        const currentUnread = conversation.unread_count || 0;
        updateConversation(conversationId, {
          unread_count: currentUnread + 1,
        });
      }
    }
  };

  /**
   * Un mensaje se editó o eliminó: si es el último del chat, actualizar la vista previa
   * @param {number} conversationId - ID de la conversación
   * @param {Object} message - Mensaje (o los campos que cambiaron, con su id)
   */
  const handleMessageChanged = (conversationId, message) => {
    const lastMessage = conversationsById.value[conversationId]?.lastMessage;
    if (lastMessage && Number(lastMessage.id) === Number(message.id)) {
      updateConversation(conversationId, { lastMessage: { ...lastMessage, ...message } });
    }
  };

  /**
   * Maneja un usuario que se unió a una conversación
   * @param {Object} data - Datos del evento
   */
  const handleUserJoined = (data) => {
    const conversation = conversationsById.value[data.conversationId];
    
    if (conversation) {
      // Agregar usuario a la conversación
      if (!conversation.users) {
        conversation.users = [];
      }
      
      const existingIndex = conversation.users.findIndex(u => u.id === data.userId);
      if (existingIndex === -1) {
        conversation.users.push({
          id: data.userId,
          username: data.username,
        });
      }
      
      updateConversation(data.conversationId, { users: conversation.users });
    }
  };

  /**
   * Maneja un usuario que abandonó una conversación
   * @param {Object} data - Datos del evento
   */
  const handleUserLeft = (data) => {
    const conversation = conversationsById.value[data.conversationId];
    
    if (conversation && conversation.users) {
      conversation.users = conversation.users.filter(u => u.id !== data.userId);
      updateConversation(data.conversationId, { users: conversation.users });
    }
  };

  /**
   * Maneja el cambio de estado de un usuario
   * @param {Object} data - Datos del evento
   */
  const handleUserStatusChanged = (data) => {
    // Actualizar estado en todas las conversaciones
    conversations.value.forEach(conversation => {
      if (conversation.users) {
        const user = conversation.users.find(u => Number(u.id) === Number(data.userId));
        if (user) {
          user.status = data.status;
          if (data.lastSeenAt) {
            user.last_seen_at = data.lastSeenAt;
          }
        }
      }
    });
    
    // También actualizar en el userStore
    userStore.updateUserStatus(data.userId, data.status, data.lastSeenAt);
  };

  /**
   * Un contacto cambió (o quitó) su foto de perfil
   * @param {{userId: number, avatar_url: string|null}} data
   */
  const handleUserProfileUpdated = (data) => {
    conversations.value.forEach(conversation => {
      const user = conversation.users?.find(u => Number(u.id) === Number(data.userId));
      if (user) user.avatar_url = data.avatar_url;
    });
    // Los mensajes buscan primero al remitente en el userStore
    userStore.updateUser(Number(data.userId), { avatar_url: data.avatar_url });
  };

  /**
   * Marca una conversación como leída
   * @param {number} conversationId - ID de la conversación
   */
  const markAsRead = (conversationId) => {
    updateConversation(conversationId, { unread_count: 0 });
    // Si queda la notificación del sistema, queda el badge del ícono
    closeConversationNotifications(conversationId);
  };

  /**
   * Evento 'conversation_read': el usuario leyó un chat en este u otro dispositivo
   * @param {{conversationId: number, unreadTotal: number}} data
   */
  const handleConversationRead = ({ conversationId }) => {
    markAsRead(conversationId);
  };

  /**
   * Archiva/desarchiva una conversación
   * @param {number} conversationId - ID de la conversación
   * @param {boolean} [isArchived] - Estado de archivo (por defecto, el inverso del actual)
   */
  const toggleArchive = async (conversationId, isArchived) => {
    if (isArchived === undefined) {
      isArchived = !conversationsById.value[conversationId]?.is_archived;
    }
    try {
      const response = await api.post(`/api/conversations/${conversationId}/archive`, {
        is_archived: isArchived,
      });
      
      updateConversation(conversationId, { is_archived: isArchived });
      
      return response.data;
    } catch (err) {
      error.value = err;
      throw err;
    }
  };

  /**
   * Fija/desfija una conversación
   * @param {number} conversationId - ID de la conversación
   * @param {boolean} [pinned] - Estado de fijado (por defecto, el inverso del actual)
   */
  const togglePin = async (conversationId, pinned = !isPinned(conversationId)) => {
    try {
      const response = await api.post(`/api/conversations/${conversationId}/pin`, {
        is_pinned: pinned,
      });

      updateConversation(conversationId, { is_pinned: pinned });
      
      return response.data;
    } catch (err) {
      error.value = err;
      throw err;
    }
  };

  /**
   * Silencia/activa notificaciones de una conversación
   * @param {number} conversationId - ID de la conversación
   * @param {boolean} [muted] - Estado de silencio (por defecto, el inverso del actual)
   */
  const toggleMute = async (conversationId, muted = !isMuted(conversationId)) => {
    try {
      const response = await api.post(`/api/conversations/${conversationId}/mute`, {
        is_muted: muted,
      });

      updateConversation(conversationId, { is_muted: muted });
      
      return response.data;
    } catch (err) {
      error.value = err;
      throw err;
    }
  };

  /**
   * Elimina una conversación
   * @param {number} conversationId - ID de la conversación
   */
  const deleteConversation = async (conversationId) => {
    try {
      const response = await api.delete(`/api/conversations/${conversationId}`);
      removeConversation(conversationId);
      return response.data;
    } catch (err) {
      error.value = err;
      throw err;
    }
  };

  /**
   * Archiva una conversación y la quita de la lista activa
   * @param {number} conversationId - ID de la conversación
   */
  const archiveConversation = async (conversationId) => {
    const result = await toggleArchive(conversationId, true);
    removeConversation(conversationId);
    return result;
  };

  /**
   * Quita una conversación de la lista (eliminada, archivada o me sacaron del grupo)
   * @param {number} conversationId - ID de la conversación
   */
  const removeConversation = (conversationId) => {
    conversations.value = conversations.value.filter(c => Number(c.id) !== Number(conversationId));
    delete conversationsById.value[conversationId];
    if (Number(currentConversation.value?.id) === Number(conversationId)) {
      clearCurrentConversation();
    }
  };

  /**
   * Integrantes actualizados de un grupo (respuesta del servidor o evento 'participants_updated').
   * Conserva mis datos de membresía que esa respuesta no trae (fijado, no leídos...).
   * @param {Conversation} updated - Conversación con la lista de integrantes nueva
   */
  const applyParticipants = (updated) => {
    const current = conversationsById.value[updated?.id];
    if (!current || !updated.users) return;
    const users = updated.users.map(user => {
      const previous = current.users?.find(u => Number(u.id) === Number(user.id));
      return previous
        ? { ...user, UserConversation: { ...previous.UserConversation, ...user.UserConversation } }
        : user;
    });
    updateConversation(updated.id, { users });
  };

  /**
   * Agrega integrantes a un grupo (solo administradores)
   * @param {number} conversationId - ID del grupo
   * @param {number[]} userIds - IDs de los usuarios
   */
  const addParticipants = async (conversationId, userIds) => {
    const response = await api.post(`/api/conversations/${conversationId}/participants`, { user_ids: userIds });
    applyParticipants(response.data.conversation);
    return response.data;
  };

  /**
   * Elimina a un integrante de un grupo (solo administradores)
   * @param {number} conversationId - ID del grupo
   * @param {number} userId - ID del usuario
   */
  const removeParticipant = async (conversationId, userId) => {
    const response = await api.delete(`/api/conversations/${conversationId}/participants/${userId}`);
    applyParticipants(response.data.conversation);
    return response.data;
  };

  /**
   * Agrega una conversación al store (si no existe)
   * @param {Conversation} conversation - Conversación
   */
  const addConversation = (conversation) => {
    if (!conversation?.id || conversationsById.value[conversation.id]) return;
    conversations.value.unshift(conversation);
    conversationsById.value[conversation.id] = conversation;
  };

  /**
   * Limpia el store
   */
  const clear = () => {
    conversations.value = [];
    currentConversation.value = null;
    conversationsById.value = {};
    error.value = null;
  };

  return {
    // Estado
    conversations,
    currentConversation,
    conversationsById,
    isLoading,
    error,
    
    // Getters
    getConversationById,
    sortedConversations,
    unreadConversations,
    unreadCount,
    archivedConversations,
    activeConversations,
    privateConversations,
    groupConversations,
    getMembership,
    getOtherUser,
    isPinned,
    isMuted,

    // Acciones
    initialize,
    fetchConversations,
    setConversations,
    createConversation,
    createPrivateConversation,
    setCurrentConversation,
    clearCurrentConversation,
    updateConversation,
    handleNewMessage,
    handleMessageChanged,
    handleUserJoined,
    handleUserLeft,
    handleUserStatusChanged,
    handleUserProfileUpdated,
    markAsRead,
    handleConversationRead,
    toggleArchive,
    togglePin,
    toggleMute,
    deleteConversation,
    archiveConversation,
    addConversation,
    removeConversation,
    applyParticipants,
    addParticipants,
    removeParticipant,
    clear,
  };
});
