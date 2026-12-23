<!--
 * @file ConversationView.vue
 * @description Vista de una conversación individual
 * @author Arquitecto de Software Senior
 -->

<template>
  <div class="conversation-view">
    <header class="conversation-header">
      <!-- Vuelve a la lista de chats (la ruta 'chat' es solo un contenedor vacío) -->
      <v-btn
        icon="mdi-arrow-left"
        variant="text"
        density="comfortable"
        :to="{ name: 'home' }"
        :aria-label="$t('chat.backToChats')"
      />
      <v-badge
        :model-value="!isGroup"
        dot
        bordered
        location="bottom end"
        offset-x="3"
        offset-y="3"
        :color="isOtherOnline ? 'success' : 'grey-lighten-1'"
      >
        <!-- Con foto: al tocarla se ve en grande -->
        <v-avatar
          :color="conversationAvatar ? undefined : getConversationColor(currentConversation, currentUserId)"
          size="40"
          :class="{ 'is-clickable': conversationAvatar }"
          :role="conversationAvatar ? 'button' : undefined"
          :aria-label="conversationAvatar ? $t('profile.viewPhoto') : undefined"
          @click="conversationAvatar && (photoViewer = true)"
        >
          <v-img v-if="conversationAvatar" :src="conversationAvatar" cover />
          <v-icon v-else-if="isGroup" icon="mdi-account-group" color="white" />
          <span v-else class="text-white font-weight-bold">{{ conversationInitials }}</span>
        </v-avatar>
      </v-badge>
      <div
        class="conversation-heading"
        :class="{ 'is-clickable': isGroup }"
        :role="isGroup ? 'button' : undefined"
        :tabindex="isGroup ? 0 : undefined"
        @click="isGroup && (membersDialog = true)"
        @keydown.enter="isGroup && (membersDialog = true)"
      >
        <h1>{{ conversationTitle }}</h1>
        <span :class="{ 'is-online': isOtherOnline || isTyping }">{{ conversationSubtitle }}</span>
      </div>
      <v-btn
        class="ml-auto"
        icon="mdi-video-outline"
        variant="text"
        density="comfortable"
        :aria-label="$t('call.start')"
        :title="$t('call.start')"
        :disabled="otherBlocked"
        :to="{ name: 'call', params: { conversationId } }"
      />
      <!-- Chat privado: bloquear o denunciar a la otra persona -->
      <v-menu v-if="!isGroup && otherUser" location="bottom end">
        <template #activator="{ props: menuProps }">
          <v-btn
            v-bind="menuProps"
            icon="mdi-dots-vertical"
            variant="text"
            density="comfortable"
            :aria-label="$t('moderation.menu')"
            data-test="chat-menu"
          />
        </template>
        <v-list density="compact">
          <v-list-item
            v-if="!otherBlocked"
            prepend-icon="mdi-cancel"
            :title="$t('moderation.block')"
            data-test="chat-block"
            @click="askBlock(otherUser)"
          />
          <v-list-item
            v-else
            prepend-icon="mdi-lock-open-variant-outline"
            :title="$t('moderation.unblock')"
            data-test="chat-unblock"
            @click="unblockUser(otherUser)"
          />
          <v-list-item
            prepend-icon="mdi-flag-outline"
            :title="$t('moderation.report')"
            base-color="error"
            data-test="chat-report"
            @click="openReportUser(otherUser)"
          />
        </v-list>
      </v-menu>
      <v-btn
        v-if="isGroup"
        icon="mdi-account-group-outline"
        variant="text"
        density="comfortable"
        :aria-label="$t('chat.groupInfo')"
        :title="$t('chat.groupInfo')"
        @click="membersDialog = true"
      />
    </header>

    <GroupMembersDialog
      v-if="isGroup"
      v-model="membersDialog"
      :conversation="currentConversation"
      @report="openReportUser"
      @block="askBlock"
    />

    <!-- Área de mensajes -->
    <div ref="messagesContainer" class="messages-container" :style="{ background: themeStore.chatBackgroundStyle }">
      <div v-if="!messages.length && !chatStore.isLoading" class="empty-messages">
        <v-icon icon="mdi-message-text-outline" size="40" />
        <p>{{ $t('chat.noMessages') }}</p>
      </div>

      <!-- Indicador de que hay más mensajes (antiguos) -->
      <div
        v-if="hasMoreMessages && !loadingMore"
        class="load-more-indicator text-center my-4"
      >
        <v-btn
          variant="text"
          color="primary"
          prepend-icon="mdi-chevron-up"
          @click="loadMoreMessages"
        >
          {{ $t('chat.loadMoreMessages') }}
        </v-btn>
      </div>

      <!-- Indicador de carga -->
      <div
        v-if="loadingMore"
        class="text-center py-4"
      >
        <v-progress-circular
          color="primary"
          indeterminate
          size="24"
        />
      </div>

      <!-- Mensajes -->
      <template v-for="(message, index) in messages" :key="message.id ?? message.tempId">
        <!-- Mensaje del sistema (fecha) -->
        <div
          v-if="message.type === 'system'"
          class="system-message-date text-center my-4"
        >
          <v-chip
            color="grey"
            variant="outlined"
            size="small"
          >
            {{ formatDate(message.created_at) }}
          </v-chip>
        </div>

        <!-- Agrupar mensajes del mismo usuario -->
        <div
          v-else
          class="message-group"
          :class="{
            'current-user': String(message.sender_id) === String(currentUserId),
            'other-user': String(message.sender_id) !== String(currentUserId),
            'first-in-group': !isSameSender(message, messages[index - 1]),
          }"
          :data-message-id="message.id"
        >
          <MessageBubble
            :message="message"
            :compact="!isFirstInGroup(message, index)"
            :show-timestamp="isFirstInGroup(message, index)"
            :can-edit="canEdit(message)"
            :can-delete="canDelete(message)"
            :status="isOwnMessage(message) ? chatStore.getMessageStatus(message) : ''"
            :highlighted="highlightedId === message.id"
            @reply="handleReply"
            @report="openReportMessage"
            @edit="handleEdit"
            @delete="handleDelete"
            @jump="jumpToMessage"
          />
        </div>
      </template>

      <!-- Indicador de que está escribiendo -->
      <div
        v-if="isTyping"
        class="typing-indicator other-user"
      >
        <MessageBubble
          :message="{
            type: 'system',
            content: $t('chat.isTyping', { name: typingUser }),
          }"
          compact
        />
      </div>
    </div>

    <div class="message-composer">
      <!-- Respondiendo a un mensaje / editando uno propio -->
      <div v-if="replyingTo || editingMessage" class="composer-context">
        <v-icon :icon="editingMessage ? 'mdi-pencil' : 'mdi-reply'" color="primary" size="small" />
        <div class="composer-context__body">
          <span class="composer-context__title">
            {{ editingMessage ? $t('chat.editingMessage') : $t('chat.replyingTo', { name: replyAuthor }) }}
          </span>
          <span class="composer-context__text">{{ contextText }}</span>
        </div>
        <v-btn
          icon="mdi-close"
          variant="text"
          size="small"
          density="comfortable"
          :aria-label="$t('common.cancel')"
          @click="cancelComposerContext"
        />
      </div>

      <!-- Chat privado con alguien bloqueado: en lugar del campo, el aviso -->
      <div v-if="otherBlocked" class="blocked-banner" data-test="blocked-banner">
        <v-icon icon="mdi-cancel" size="18" />
        <span>{{ $t('moderation.blockedBanner') }}</span>
        <v-btn size="small" variant="tonal" color="primary" @click="unblockUser(otherUser)">{{ $t('moderation.unblock') }}</v-btn>
      </div>
      <MessageInput
        v-else
        ref="messageInput"
        :placeholder="$t('chat.typeMessage')"
        :has-voice-capability="!editingMessage"
        @send="sendMessage"
        @send:voice="sendVoiceMessage"
        @send:file="sendFiles"
        @change="handleTyping"
        @keydown.esc="cancelComposerContext"
        @ocr="ocrDialog = true"
        :can-create-poll="isGroup && !editingMessage"
        @poll="pollDialog = true"
      />
    </div>

    <!-- Denunciar un mensaje o a un usuario -->
    <ReportDialog v-model="reportDialog" :target="reportTarget" />

    <!-- Confirmar bloqueo -->
    <v-dialog v-model="blockDialog" max-width="420">
      <v-card>
        <v-card-title class="text-wrap">{{ $t('moderation.blockConfirmTitle', { name: blockCandidateName }) }}</v-card-title>
        <v-card-text>{{ $t('moderation.blockConfirmText') }}</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="blockDialog = false">{{ $t('common.cancel') }}</v-btn>
          <v-btn color="error" variant="flat" :loading="blocking" data-test="block-confirm" @click="confirmBlock">{{ $t('moderation.block') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Documento escaneado a texto (cuentas empresariales) -->
    <DocumentOcrDialog v-model="ocrDialog" @use-text="useOcrText" />

    <!-- Encuesta (solo grupos) -->
    <CreatePollDialog
      v-if="isGroup && conversationId"
      v-model="pollDialog"
      :conversation-id="conversationId"
      @created="onPollCreated"
    />

    <!-- Foto de perfil en grande -->
    <v-dialog v-model="photoViewer" max-width="480">
      <v-card class="photo-viewer">
        <v-img :src="conversationAvatar" :alt="conversationTitle" aspect-ratio="1" cover />
        <v-card-title class="text-center">{{ conversationTitle }}</v-card-title>
        <v-btn
          class="photo-viewer__close"
          icon="mdi-close"
          variant="flat"
          size="small"
          :aria-label="$t('common.close')"
          @click="photoViewer = false"
        />
      </v-card>
    </v-dialog>

    <!-- Confirmación para eliminar un mensaje -->
    <v-dialog v-model="deleteDialog" max-width="360">
      <v-card>
        <v-card-title class="text-h6">{{ $t('chat.deleteMessageTitle') }}</v-card-title>
        <v-card-text>{{ $t('chat.deleteMessageText') }}</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="deleteDialog = false">{{ $t('common.cancel') }}</v-btn>
          <v-btn color="error" variant="flat" :loading="deleting" @click="confirmDelete">
            {{ $t('common.delete') }}
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, inject, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/authStore';
import { useUserStore } from '@/stores/userStore';
import { useConversationStore } from '@/stores/conversationStore';
import { useChatStore } from '@/stores/chatStore';
import { useSocketStore } from '@/stores/socketStore';
import { useThemeStore } from '@/stores/themeStore';
import { useI18n } from 'vue-i18n';
import MessageInput from '@/components/chat/MessageInput.vue';
import MessageBubble from '@/components/chat/MessageBubble.vue';
import GroupMembersDialog from '@/components/chat/GroupMembersDialog.vue';
import DocumentOcrDialog from '@/components/chat/DocumentOcrDialog.vue';
import CreatePollDialog from '@/components/chat/CreatePollDialog.vue';
import ReportDialog from '@/components/chat/ReportDialog.vue';
import { useBlockStore } from '@/stores/blockStore';
import { compressImage } from '@/utils/imageCompression';
import { resolveMediaUrl } from '@/utils/media';
import {
  getOtherUser,
  getConversationTitle,
  getInitials,
  formatRelativeTime,
  getMessagePreview,
  getConversationColor,
  getUserDisplayName,
} from '@/utils/conversationDisplay';

// ============================================
// INJECT
// ============================================

const device = inject('device');
const snackbar = inject('snackbar');

// ============================================
// STORES
// ============================================

const route = useRoute();
const router = useRouter();
const { t, locale } = useI18n();
const authStore = useAuthStore();
const userStore = useUserStore();
const conversationStore = useConversationStore();
const chatStore = useChatStore();
const socketStore = useSocketStore();
const themeStore = useThemeStore();

// ============================================
// ESTADO LOCAL
// ============================================

const isMobile = computed(() => device?.isMobile?.value || false);
const loadingMore = ref(false);
let typingTimeout = null;
let isLocalUserTyping = false;

const messageInput = ref(null);
const ocrDialog = ref(false);
const pollDialog = ref(false);

// La encuesta recién creada: se muestra enseguida (el aviso por socket llega igual y no se duplica)
const onPollCreated = ({ message }) => {
  if (!message) return;
  chatStore.addTextMessage({ message, conversationId: message.conversation_id, clientMessageId: null });
  conversationStore.handleNewMessage(message.conversation_id, message);
};

// Texto extraído de un documento: queda en el cuadro de mensaje para revisarlo antes de enviar
const MAX_MESSAGE_LENGTH = 5000;
const useOcrText = async (text) => {
  await nextTick();
  messageInput.value?.setText(text.slice(0, MAX_MESSAGE_LENGTH));
  if (text.length > MAX_MESSAGE_LENGTH) snackbar?.show?.({ text: t('ocr.cutForChat', { n: MAX_MESSAGE_LENGTH }), color: 'warning' });
};
const replyingTo = ref(null);
const editingMessage = ref(null);
const deleteDialog = ref(false);
const messageToDelete = ref(null);
const deleting = ref(false);
const highlightedId = ref(null);
let highlightTimeout = null;
const membersDialog = ref(false);

// ============================================
// COMPUTED
// ============================================

const currentUserId = computed(() => authStore.user?.id);
const messagesContainer = ref(null);

const conversationId = computed(() => {
  return route.params.conversationId;
});

const messages = computed(() => {
  return chatStore.messages.filter(m => Number(m.conversation_id) === Number(conversationId.value));
});

const currentConversation = computed(() => conversationStore.conversationsById[conversationId.value]);

const isGroup = computed(() => currentConversation.value?.type === 'group');

const otherUser = computed(() => getOtherUser(currentConversation.value, currentUserId.value));

// ============================================
// MODERACIÓN: bloquear y denunciar
// ============================================
const blockStore = useBlockStore();
// Chat privado con alguien que bloqueé: no se puede escribir ni llamar
const otherBlocked = computed(() => !isGroup.value && blockStore.isBlocked(otherUser.value?.id));

const reportDialog = ref(false);
const reportTarget = ref(null);
const blockDialog = ref(false);
const blockCandidate = ref(null);
const blocking = ref(false);
const blockCandidateName = computed(() => getUserDisplayName(blockCandidate.value));

const openReportMessage = (message) => {
  const sender = message.sender || { id: message.sender_id };
  reportTarget.value = {
    type: 'message',
    messageId: message.id,
    userId: message.sender_id,
    name: getUserDisplayName(sender),
    user: sender,
  };
  reportDialog.value = true;
};

const openReportUser = (user) => {
  if (!user?.id) return;
  reportTarget.value = { type: 'user', userId: user.id, name: getUserDisplayName(user), user };
  reportDialog.value = true;
};

const askBlock = (user) => {
  if (!user?.id) return;
  blockCandidate.value = user;
  blockDialog.value = true;
};

const confirmBlock = async () => {
  const user = blockCandidate.value;
  if (!user || blocking.value) return;
  blocking.value = true;
  try {
    await blockStore.block(user);
    snackbar?.success(t('moderation.blocked', { name: getUserDisplayName(user) }));
    blockDialog.value = false;
  } catch {
    snackbar?.error(t('moderation.errors.generic'));
  } finally {
    blocking.value = false;
  }
};

const unblockUser = async (user) => {
  if (!user?.id) return;
  try {
    await blockStore.unblock(user.id);
    snackbar?.success(t('moderation.unblocked', { name: getUserDisplayName(user) }));
  } catch {
    snackbar?.error(t('moderation.errors.generic'));
  }
};

const conversationTitle = computed(() =>
  currentConversation.value ? getConversationTitle(currentConversation.value, currentUserId.value) : t('chat.chat')
);

const conversationInitials = computed(() => getInitials(conversationTitle.value));

const conversationAvatar = computed(() =>
  resolveMediaUrl(isGroup.value ? currentConversation.value?.avatar_url : otherUser.value?.avatar_url)
);

const photoViewer = ref(false);

const isOtherOnline = computed(() => !isGroup.value && otherUser.value?.status === 'online');

// "Últ. vez hace X" debe avanzar aunque no lleguen eventos
const now = ref(Date.now());
const clock = setInterval(() => { now.value = Date.now(); }, 60 * 1000);

const conversationSubtitle = computed(() => {
  if (isTyping.value) return t('chat.typing');
  if (isGroup.value) {
    const members = currentConversation.value?.users || [];
    const online = members.filter(u => Number(u.id) !== Number(currentUserId.value) && u.status === 'online').length;
    return online > 0
      ? `${t('chat.participants', { n: members.length })} · ${t('chat.onlineCount', { n: online })}`
      : t('chat.participants', { n: members.length });
  }
  const user = otherUser.value;
  if (!user) return '';
  if (user.status === 'online') return t('chat.online');
  if (!user.last_seen_at) return t('chat.offline');
  return t('chat.lastSeen', { time: formatRelativeTime(user.last_seen_at, locale.value, now.value) });
});

const hasMoreMessages = computed(() => {
  return chatStore.hasMoreMessages && messages.value.length > 0;
});

// Otros usuarios escribiendo en esta conversación (eventos 'user_typing' del socket)
const typingUserIds = computed(() => {
  return chatStore.currentTypingUsers.filter(id => id !== Number(currentUserId.value));
});

const isTyping = computed(() => typingUserIds.value.length > 0);

const typingUser = computed(() => {
  return typingUserIds.value
    .map(id => getUserName(userStore.getUserById(id) || currentConversation.value?.users?.find(u => Number(u.id) === id)))
    .join(', ');
});

// ============================================
// MÉTODOS
// ============================================

const isSameSender = (currentMessage, previousMessage) => {
  if (!previousMessage || previousMessage.type === 'system') return false;
  return currentMessage.sender_id === previousMessage.sender_id;
};

const isFirstInGroup = (currentMessage, index) => {
  if (index === 0) return true;
  return !isSameSender(currentMessage, messages.value[index - 1]);
};

const formatDate = (dateString) => {
  if (!dateString) return '';
  
  const date = new Date(dateString);
  const now = new Date();
  const diffInHours = (now - date) / (1000 * 60 * 60);
  
  if (diffInHours < 24) {
    return date.toLocaleDateString([], { weekday: 'long' });
  } else if (diffInHours < 48) {
    return t('chat.yesterday');
  } else if (diffInHours < 7 * 24) {
    return date.toLocaleDateString([], { weekday: 'short' });
  } else {
    return date.toLocaleDateString([], { 
      day: 'numeric', 
      month: 'short',
      year: 'numeric' 
    });
  }
};

const loadMoreMessages = async () => {
  if (loadingMore.value || !conversationId.value) return;
  
  const container = messagesContainer.value;
  const previousScrollHeight = container?.scrollHeight || 0;

  try {
    loadingMore.value = true;
    await chatStore.loadMoreMessages(conversationId.value);

    // Mantener la posición visual al agregar mensajes arriba
    await nextTick();
    if (container) {
      container.scrollTop += container.scrollHeight - previousScrollHeight;
    }
  } catch (error) {
    console.error('Error al cargar más mensajes:', error);
    snackbar?.error(t('chat.loadMoreError'));
  } finally {
    loadingMore.value = false;
  }
};

// ---- Responder / editar / eliminar ----

const isOwnMessage = (message) => String(message.sender_id) === String(currentUserId.value);

// Rol del usuario actual en esta conversación (users[].UserConversation.role)
const myRole = computed(() => conversationStore.getMembership(currentConversation.value).role);

const canEdit = (message) =>
  isOwnMessage(message) && !message.is_deleted && message.id != null && message.message_type === 'text';

// Igual que el backend: lo propio, o cualquier mensaje si es admin del grupo
const canDelete = (message) =>
  !message.is_deleted && message.id != null && (isOwnMessage(message) || (isGroup.value && myRole.value === 'admin'));

const replyAuthor = computed(() => {
  const message = replyingTo.value;
  if (!message) return '';
  if (isOwnMessage(message)) return t('chat.you');
  return getUserName(message.sender || userStore.getUserById(message.sender_id));
});

const contextText = computed(() => {
  const message = editingMessage.value || replyingTo.value;
  if (!message) return '';
  return getMessagePreview(message);
});

const cancelComposerContext = () => {
  if (editingMessage.value) messageInput.value?.clear();
  replyingTo.value = null;
  editingMessage.value = null;
};

const handleReply = (message) => {
  editingMessage.value = null;
  replyingTo.value = message;
  messageInput.value?.focus();
};

const handleEdit = (message) => {
  replyingTo.value = null;
  editingMessage.value = message;
  messageInput.value?.setText(message.content || '');
  nextTick(() => messageInput.value?.focus());
};

const handleDelete = (message) => {
  messageToDelete.value = message;
  deleteDialog.value = true;
};

const confirmDelete = async () => {
  const message = messageToDelete.value;
  if (!message) return;
  deleting.value = true;
  try {
    await chatStore.deleteMessage(message.id);
    if (Number(replyingTo.value?.id) === Number(message.id)) replyingTo.value = null;
    if (Number(editingMessage.value?.id) === Number(message.id)) cancelComposerContext();
    deleteDialog.value = false;
  } catch (error) {
    console.error('Error al eliminar mensaje:', error);
    snackbar?.error(error?.response?.data?.message || t('chat.deleteError'));
  } finally {
    deleting.value = false;
    messageToDelete.value = null;
  }
};

// Ir al mensaje citado y resaltarlo un momento
const jumpToMessage = (messageId) => {
  const element = messagesContainer.value?.querySelector(`[data-message-id="${messageId}"]`);
  if (!element) {
    snackbar?.show?.({ text: t('chat.messageNotLoaded'), color: 'info' });
    return;
  }
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  highlightedId.value = Number(messageId);
  clearTimeout(highlightTimeout);
  highlightTimeout = setTimeout(() => { highlightedId.value = null; }, 1600);
};

const scrollToBottom = async () => {
  await nextTick();
  const container = messagesContainer.value;
  if (container) {
    container.scrollTo({
      top: container.scrollHeight,
      behavior: 'smooth',
    });
  }
};

const stopTyping = () => {
  clearTimeout(typingTimeout);
  typingTimeout = null;
  if (isLocalUserTyping) {
    isLocalUserTyping = false;
    chatStore.sendTyping(false);
  }
};

const handleTyping = (text) => {
  if (!text) {
    stopTyping();
    return;
  }
  if (!isLocalUserTyping) {
    isLocalUserTyping = true;
    chatStore.sendTyping(true);
  }
  clearTimeout(typingTimeout);
  typingTimeout = setTimeout(stopTyping, 3000);
};

const sendMessage = async ({ content }) => {
  stopTyping();

  // En modo edición el botón de enviar guarda el cambio
  if (editingMessage.value) {
    const message = editingMessage.value;
    editingMessage.value = null;
    if (content === message.content) return;
    try {
      await chatStore.editMessage(message.id, content);
    } catch (error) {
      console.error('Error al editar mensaje:', error);
      snackbar?.error(error?.response?.data?.message || error.message || t('chat.editError'));
    }
    return;
  }

  const replyTo = replyingTo.value;
  replyingTo.value = null;
  try {
    await chatStore.sendTextMessage(content, { replyTo });
    scrollToBottom();
  } catch (error) {
    console.error('Error al enviar mensaje:', error);
    snackbar?.error(error.message || t('chat.sendError'));
  }
};

const sendVoiceMessage = async (audio, duration) => {
  const replyTo = replyingTo.value;
  replyingTo.value = null;
  try {
    await chatStore.sendAudioMessage(audio, duration, { replyTo });
    scrollToBottom();
  } catch (error) {
    console.error('Error al enviar audio:', error);
    snackbar?.error(error.message || t('chat.sendAudioError'));
  }
};

// Mismo límite que el servidor (MAX_FILE_SIZE_MB en el .env del backend)
const MAX_FILE_MB = Number(import.meta.env.VITE_MAX_FILE_SIZE_MB) || 10;

/**
 * Fotos, videos o documentos elegidos (o la foto recién sacada con la cámara).
 * Se envían de a uno; las fotos se achican antes de subirlas.
 */
const sendFiles = async (files) => {
  let replyTo = replyingTo.value;
  replyingTo.value = null;

  for (const original of files) {
    const file = original.type.startsWith('image/') ? await compressImage(original) : original;
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      snackbar?.error(t('chat.attach.tooLarge', { name: original.name, max: MAX_FILE_MB }));
      continue;
    }
    try {
      const sending = chatStore.sendAttachment(file, { replyTo });
      replyTo = null; // la respuesta va solo en el primero
      scrollToBottom();
      await sending;
    } catch (error) {
      console.error('Error al enviar archivo:', error);
      const status = error?.response?.status;
      const code = error?.response?.data?.error;
      const reason = ['blocked', 'blocked_by_you'].includes(code) ? t(`moderation.errors.${code}`)
        : status === 415 ? t('chat.attach.notAllowed', { name: original.name })
        : status === 413 ? t('chat.attach.tooLarge', { name: original.name, max: MAX_FILE_MB })
          : t('chat.attach.error', { name: original.name });
      snackbar?.error(reason);
    }
  }
};

const getUserName = (user) => {
  if (!user) return t('chat.someone');
  return `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username || t('chat.user');
};

/**
 * Abre una conversación: la marca como actual, se une a la sala y carga mensajes
 * @param {string|number} id - ID de la conversación
 */
const openConversation = async (id) => {
  chatStore.currentConversationId = Number(id);

  // Marcarla como actual para que los mensajes entrantes no sumen "no leídos"
  const conversation = conversationStore.conversationsById[id];
  if (conversation) {
    conversationStore.setCurrentConversation(conversation);
  }

  try {
    await socketStore.joinConversation(id);
  } catch (error) {
    console.error('Error al conectar con el chat:', error);
    snackbar?.error(t('chat.connectionError'));
  }
  try {
    await chatStore.fetchMessages(id);
    scrollToBottom();
  } catch (error) {
    console.error('Error al cargar mensajes:', error);
    snackbar?.error(t('chat.loadMessagesError'));
  }

  // Marcar la conversación como leída
  conversationStore.markAsRead(id);
};

// ============================================
// MONTAJE
// ============================================

onMounted(async () => {
  blockStore.load();
  if (conversationId.value) {
    await openConversation(conversationId.value);
  }
});

// ============================================
// LIMPIEZA
// ============================================

onUnmounted(() => {
  clearInterval(clock);
  clearTimeout(highlightTimeout);
  stopTyping();
  if (conversationId.value) {
    socketStore.leaveConversation(conversationId.value);
  }
  conversationStore.clearCurrentConversation();
});

// ============================================
// WATCHERS
// ============================================

import { watch } from 'vue';

// Hacer scroll al final solo cuando llega un mensaje nuevo al final
// (no al cargar mensajes antiguos arriba)
watch(() => {
  const last = messages.value[messages.value.length - 1];
  return last ? (last.id ?? last.tempId) : null;
}, (lastKey) => {
  if (lastKey != null) {
    scrollToBottom();
  }
});

// Si las conversaciones se cargan después de abrir la vista, marcar la actual
watch(currentConversation, (conversation, previous) => {
  if (conversation && Number(conversationStore.currentConversation?.id) !== Number(conversation.id)) {
    conversationStore.setCurrentConversation(conversation);
  }

  // Un administrador me eliminó del grupo mientras lo tenía abierto
  if (!conversation && previous?.type === 'group' && Number(previous.id) === Number(conversationId.value)) {
    membersDialog.value = false;
    snackbar?.show?.({ text: t('chat.removedFromGroup'), color: 'info' });
    router.replace({ name: 'home' });
  }
});

// Escuchar cambios en la conversación
watch(() => conversationId.value, async (newId, oldId) => {
  stopTyping();
  cancelComposerContext();
  if (oldId) {
    socketStore.leaveConversation(oldId);
  }
  if (newId) {
    await openConversation(newId);
  }
});
</script>

<style lang="scss" scoped>
// La vista ocupa todo el alto disponible:
//   header (fijo) / mensajes (único elemento con scroll) / input (fijo abajo)
.conversation-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background-color: var(--app-bg);

  .conversation-header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 64px;
    padding: 8px 16px;
    // En el celular la barra de la app se oculta en el chat: respetar el notch / barra de estado
    padding-top: max(8px, env(safe-area-inset-top));
    background-color: var(--app-surface);
    border-bottom: 1px solid var(--app-border);
    box-shadow: var(--app-shadow-sm);
    z-index: 2;

    .conversation-heading {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      min-width: 0;

      // En grupos abre la lista de integrantes
      &.is-clickable {
        cursor: pointer;
      }

      h1 {
        margin: 0;
        overflow: hidden;
        color: var(--app-text);
        font-size: 1.05rem;
        font-weight: 600;
        line-height: 1.3;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      span {
        overflow: hidden;
        color: var(--app-text-muted);
        font-size: 0.8rem;
        text-overflow: ellipsis;
        white-space: nowrap;

        &.is-online {
          color: rgb(var(--v-theme-success));
          font-weight: 500;
        }
      }
    }
  }

  // Celular: menos relleno para que entre el nombre
  @media (max-width: 599px) {
    .conversation-header {
      gap: 8px;
      min-height: 56px;
      padding-left: 4px;
      padding-right: 12px;
    }
  }

  // Único contenedor con scroll
  .messages-container {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px clamp(12px, 4vw, 48px);
    display: flex;
    flex-direction: column;
    gap: 2px;
    background-color: var(--app-bg);
    background-image: radial-gradient(rgba(var(--v-theme-primary), 0.06) 1px, transparent 1px);
    background-size: 22px 22px;

    .empty-messages {
      display: grid;
      flex: 1;
      place-content: center;
      justify-items: center;
      gap: 8px;
      color: var(--app-text-muted);
      text-align: center;
    }

    .message-group {
      display: flex;

      &.current-user {
        justify-content: flex-end;
      }

      &.other-user {
        justify-content: flex-start;
      }

      &.first-in-group {
        margin-top: 10px;
      }
    }

    .system-message-date {
      margin: 8px 0;

      .v-chip {
        font-size: 0.75rem;
        background-color: var(--app-surface);
      }
    }

    .typing-indicator {
      display: flex;
      margin-top: 6px;

      &.other-user {
        justify-content: flex-start;
      }
    }

    .load-more-indicator {
      margin: 4px 0 12px;
    }
  }

  // Input fijo abajo: no se mueve aunque se deslicen los mensajes
  .message-composer {
    flex: 0 0 auto;
    position: sticky;
    bottom: 0;
    z-index: 2;
    padding: 10px clamp(12px, 4vw, 48px);
    padding-bottom: max(10px, env(safe-area-inset-bottom));
    background-color: var(--app-surface);
    border-top: 1px solid var(--app-border);
    box-shadow: 0 -4px 14px rgba(0, 0, 0, 0.05);
  }

  // Barra "Respondiendo a… / Editando" sobre el input
  .composer-context {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
    padding: 6px 6px 6px 12px;
    border-left: 3px solid rgb(var(--v-theme-primary));
    border-radius: 8px;
    background-color: rgba(var(--v-theme-primary), 0.08);

    &__body {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      min-width: 0;
    }

    &__title {
      color: rgb(var(--v-theme-primary));
      font-size: 0.78rem;
      font-weight: 600;
    }

    &__text {
      overflow: hidden;
      color: var(--app-text-muted);
      font-size: 0.85rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
}

// Animaciones
@keyframes slideIn {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.message-group {
  animation: slideIn 0.18s ease-out;
}

@media (max-width: 600px) {
  .conversation-view .conversation-header {
    min-height: 56px;
    padding: 6px 8px;
  }
}

.is-clickable {
  cursor: pointer;
}

.photo-viewer {
  position: relative;

  .photo-viewer__close {
    position: absolute;
    top: 8px;
    right: 8px;
    background: rgba(0, 0, 0, 0.45);
    color: #fff;
  }
}

// Chat privado con alguien bloqueado: aviso en lugar del campo de texto
.blocked-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 0.9rem;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
  background: rgba(var(--v-theme-on-surface), 0.06);
}
</style>
