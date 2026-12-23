<!--
 * @file AppLayout.vue
 * @description Layout principal de la aplicación (para usuarios autenticados)
 * @author Arquitecto de Software Senior
 -->

<template>
    <!-- Navbar superior -->
    <!-- En el celular, dentro de un chat manda el encabezado de la conversación (con su flecha) -->
    <v-app-bar
      app
      :model-value="!(isMobile && currentRoute.name === 'conversation')"
      :elevation="appBarElevation"
      color="primary"
      density="comfortable"
    >
      <!-- Botón para abrir/cerrar el menú lateral (arranca cerrado, también en escritorio) -->
      <v-app-bar-nav-icon
        variant="text"
        color="white"
        @click="drawer = !drawer"
      />

      <!-- Logo -->
      <v-toolbar-title class="text-white font-weight-bold flex-shrink-0">
        <router-link :to="{ name: 'home' }" class="text-white text-decoration-none">
          {{ $t('app.name') }}
        </router-link>
      </v-toolbar-title>

      <!-- Spacer -->
      <v-spacer />

      <!-- Selector de idioma -->
      <v-menu
        :close-on-content-click="false"
        location="bottom end"
        transition="scale-transition"
      >
        <template v-slot:activator="{ props: menuProps }">
          <v-btn
            v-if="isMobile"
            v-bind="menuProps"
            variant="text"
            icon="mdi-translate"
            color="white"
            :aria-label="currentLanguageName"
          />
          <v-btn
            v-else
            v-bind="menuProps"
            variant="text"
            prepend-icon="mdi-translate"
            class="text-white"
          >
            {{ currentLanguageName }}
          </v-btn>
        </template>
        <v-list density="compact" nav>
          <v-list-item
            v-for="lang in availableLanguages"
            :key="lang.value"
            :value="lang.value"
            @click="changeLanguage(lang.value)"
          >
            <v-list-item-title>{{ lang.text }}</v-list-item-title>
            <template v-if="lang.value === currentLanguage" v-slot:append>
              <v-icon icon="mdi-check" color="primary" size="small" />
            </template>
          </v-list-item>
        </v-list>
      </v-menu>

      <!-- Menú de usuario -->
      <v-menu
        :close-on-content-click="true"
        location="bottom end"
        transition="scale-transition"
      >
        <template v-slot:activator="{ props: menuProps }">
          <!-- En el celular solo el avatar (botón redondo) para que entre la barra -->
          <v-btn
            v-bind="menuProps"
            variant="text"
            :icon="isMobile"
            :class="{ 'ml-2': !isMobile }"
          >
            <v-avatar
              v-if="currentUser?.avatar_url"
              :image="currentUser.avatar_url"
              size="32"
            />
            <v-avatar
              v-else
              :color="getAvatarColor(currentUser?.id)"
              size="32"
              class="user-avatar"
            >
              <span class="text-white text-subtitle-1 font-weight-bold">
                {{ currentUserInitials }}
              </span>
            </v-avatar>
            <span
              v-if="!isMobile"
              class="ml-2 text-white"
            >
              {{ currentUserFullName }}
            </span>
          </v-btn>
        </template>
        <v-card min-width="250">
          <v-list density="compact" nav>
            <v-list-item :to="{ name: 'preferences-settings', hash: '#profile-photo' }">
              <template v-slot:prepend>
                <v-icon icon="mdi-account-circle" />
              </template>
              <v-list-item-title>{{ $t('profile.photo') }}</v-list-item-title>
            </v-list-item>
            <v-list-item :to="{ name: 'preferences-settings' }">
              <template v-slot:prepend>
                <v-icon icon="mdi-cog-outline" />
              </template>
              <v-list-item-title>{{ $t('settings.preferences') }}</v-list-item-title>
            </v-list-item>
            <!-- Solo super admin y responsables de organización: el panel es otra app (/admin) -->
            <v-list-item v-if="canOpenAdminPanel" href="/admin">
              <template v-slot:prepend>
                <v-icon icon="mdi-view-dashboard-outline" />
              </template>
              <v-list-item-title>{{ $t('admin.panel') }}</v-list-item-title>
            </v-list-item>
            <v-divider class="my-2" />
            <v-list-item @click="logout">
              <template v-slot:prepend>
                <v-icon icon="mdi-logout" />
              </template>
              <v-list-item-title class="text-error">{{ $t('auth.logout') }}</v-list-item-title>
            </v-list-item>
          </v-list>
        </v-card>
      </v-menu>
    </v-app-bar>

    <!-- Navigation Drawer (menú lateral) -->
    <v-navigation-drawer
      v-model="drawer"
      :temporary="isMobile"
      :permanent="!isMobile"
      :width="navigationWidth"
      :rail="!isMobile && rail"
      @update:rail="rail = $event"
    >
      <!-- Header del drawer -->
      <template v-slot:prepend>
        <v-list-item v-if="!isMobile || !rail" lines="two">
          <v-list-item-avatar
            v-if="currentUser?.avatar_url"
            :image="currentUser.avatar_url"
            rounded="0"
          />
          <v-list-item-avatar
            v-else
            :color="getAvatarColor(currentUser?.id)"
            rounded="0"
          >
            <span class="text-white text-h6 font-weight-bold">
              {{ currentUserInitials }}
            </span>
          </v-list-item-avatar>
          <v-list-item-title class="font-weight-bold">
            {{ currentUserFullName }}
          </v-list-item-title>
          <v-list-item-subtitle>
            {{ currentUser?.email }}
          </v-list-item-subtitle>
        </v-list-item>
      </template>

      <!-- Lista de navegación -->
      <v-list density="compact" nav>
        <v-list-item
          :to="{ name: 'home' }"
          :active="currentRoute.name === 'home'"
          prepend-icon="mdi-home"
        >
          <v-list-item-title>{{ $t('common.home') }}</v-list-item-title>
        </v-list-item>

        <v-list-item
          :to="{ name: 'learn' }"
          :active="currentRoute.name === 'learn'"
          prepend-icon="mdi-school-outline"
        >
          <v-list-item-title>{{ $t('learn.menu') }}</v-list-item-title>
        </v-list-item>

        <v-list-item
          :to="{ name: 'new-conversation' }"
          :active="currentRoute.name === 'new-conversation'"
          prepend-icon="mdi-message-plus"
        >
          <v-list-item-title>{{ $t('chat.newConversation') }}</v-list-item-title>
        </v-list-item>

        <v-divider class="my-2" />

        <v-list-subheader>{{ $t('common.recent') }}</v-list-subheader>
        
        <!-- Conversaciones recientes -->
        <v-list-item
          v-for="conversation in recentConversations"
          :key="conversation.id"
          :to="{ name: 'conversation', params: { conversationId: conversation.id } }"
          :active="currentRoute.name === 'conversation' && String(currentRoute.params.conversationId) === String(conversation.id)"
          lines="two"
          class="mt-1"
        >
          <template v-slot:prepend>
            <v-badge
              :model-value="conversation.type !== 'group'"
              dot
              bordered
              location="bottom end"
              offset-x="3"
              offset-y="3"
              :color="getOtherUser(conversation, currentUser?.id)?.status === 'online' ? 'success' : 'grey-lighten-1'"
              class="mr-3"
            >
              <v-avatar size="36" :color="getConversationAvatar(conversation) ? undefined : getConversationColor(conversation, currentUser?.id)">
                <v-img v-if="getConversationAvatar(conversation)" :src="getConversationAvatar(conversation)" cover />
                <span v-else class="text-white text-caption font-weight-bold">
                  {{ getInitials(getConversationTitle(conversation, currentUser?.id)) }}
                </span>
              </v-avatar>
            </v-badge>
          </template>
          <v-list-item-title>
            {{ getConversationTitle(conversation, currentUser?.id) }}
          </v-list-item-title>
          <v-list-item-subtitle>
            <span v-if="lastMessageText(conversation)">{{ truncateMessage(lastMessageText(conversation)) }}</span>
            <span v-else class="text-grey">{{ $t('chat.noMessages') }}</span>
          </v-list-item-subtitle>
          <template v-slot:append>
            <v-chip
              v-if="conversation.unread_count > 0"
              :color="conversation.unread_count > 0 ? 'error' : 'grey'"
              size="x-small"
              class="mt-1"
            >
              {{ conversation.unread_count }}
            </v-chip>
            <span class="text-caption text-grey">{{ formatTime(conversation.last_message_at || conversation.updated_at) }}</span>
          </template>
        </v-list-item>
      </v-list>

      <!-- Botón para nueva conversación (mobile) -->
      <template v-slot:append v-if="isMobile">
        <div class="pa-2">
          <v-btn
            block
            color="primary"
            prepend-icon="mdi-plus"
            :to="{ name: 'new-conversation' }"
          >
            {{ $t('chat.newConversation') }}
          </v-btn>
        </div>
      </template>
    </v-navigation-drawer>

    <!-- Contenido principal -->
    <v-main class="app-main">
      <div class="app-main__content" :class="{ 'is-chat': isChatRoute }">
        <router-view />
      </div>
    </v-main>

    <!-- Botón flotante para nueva conversación (desktop) -->
    <v-btn
      v-if="!isMobile && !['chat', 'conversation', 'new-conversation'].includes(currentRoute.name)"
      color="primary"
      icon="mdi-message-plus"
      size="large"
      class="fixed-bottom-right"
      :to="{ name: 'new-conversation' }"
      fab
    />

    <!-- Asistente de IA (tutor de idiomas y ayuda de la app): solo en Inicio y Aprender -->
    <AiAssistant
      v-if="['home', 'learn'].includes(currentRoute.name)"
      :stacked="!isMobile"
    />
</template>

<script setup>
import { ref, computed, onMounted, inject } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useThemeStore } from '@/stores/themeStore';
import { useAuthStore } from '@/stores/authStore';
import { useConversationStore } from '@/stores/conversationStore';
import {
  getOtherUser,
  getConversationTitle,
  getInitials,
  getMessagePreview,
  getAvatarColor,
  getConversationColor,
} from '@/utils/conversationDisplay';
import { useTranslationStore } from '@/stores/translationStore';
import { useUserStore } from '@/stores/userStore';
import api from '@/services/api';
import AiAssistant from '@/components/ai/AiAssistant.vue';

// ============================================
// STORES
// ============================================

const router = useRouter();
const route = useRoute();
const themeStore = useThemeStore();
const authStore = useAuthStore();
const conversationStore = useConversationStore();
const translationStore = useTranslationStore();
const userStore = useUserStore();
const { locale, t } = useI18n();

// ============================================
// INJECT
// ============================================

const device = inject('device');
const snackbar = inject('snackbar');

// ============================================
// ESTADO LOCAL
// ============================================

const drawer = ref(false);
const rail = ref(false);

// ============================================
// COMPUTED
// ============================================

const isMobile = computed(() => device?.isMobile?.value || false);

const navigationWidth = computed(() => {
  if (isMobile.value) return 300;
  return rail.value ? 72 : 300;
});

const appBarElevation = computed(() => {
  return themeStore.currentTheme === 'dark' ? 4 : 2;
});

const currentRoute = computed(() => route);

// Las vistas de chat manejan su propio scroll (mensajes) y mantienen el input fijo
const isChatRoute = computed(() => ['home', 'chat', 'conversation'].includes(route.name));

const currentUser = computed(() => authStore.user);

const currentUserInitials = computed(() => {
  if (!currentUser.value) return 'U';
  const firstName = currentUser.value.first_name || '';
  const lastName = currentUser.value.last_name || '';
  return (firstName.charAt(0) + lastName.charAt(0)).toUpperCase();
});

const currentUserFullName = computed(() => {
  if (!currentUser.value) return t('chat.user');
  return `${currentUser.value.first_name || ''} ${currentUser.value.last_name || ''}`.trim() || currentUser.value.username || t('chat.user');
});

const recentConversations = computed(() => {
  return conversationStore.sortedConversations.slice(0, 5);
});

// Idiomas disponibles: los mismos que ofrece el registro (tabla languages, vía /api/languages),
// cada uno con su nombre en su propio idioma
const availableLanguages = computed(() => translationStore.languages
  .filter(language => language.is_active !== false)
  .map(language => ({ value: language.code, text: language.native_name || language.name })));

// Idioma al que se le traducen los mensajes: el elegido o, si no eligió, su idioma nativo
// (igual que el servidor). No es el idioma de las etiquetas, que sigue al navegador.
const currentLanguage = computed(() => {
  const user = authStore.user;
  const byId = (id) => translationStore.languages.find(language => language.id === Number(id))?.code;
  return user?.preferredLanguage?.code || byId(user?.preferred_language_id)
    || user?.nativeLanguage?.code || byId(user?.native_language_id)
    || locale.value;
});

const currentLanguageName = computed(() => {
  const lang = availableLanguages.value.find(l => l.value === currentLanguage.value);
  return lang ? lang.text : (currentLanguage.value || '').toUpperCase();
});

// ============================================
// MÉTODOS
// ============================================

const changeLanguage = async (lang) => {
  try {
    if (!translationStore.languages.length) {
      await translationStore.fetchLanguages();
    }
    const language = translationStore.languages.find(item => item.code === lang);
    if (!language) throw new Error(`Idioma no disponible: ${lang}`);

    const response = await api.patch('/api/auth/me', {
      // Un solo idioma por usuario: el servidor guarda el mismo en las dos columnas
      native_language_id: language.id,
      preferred_language_id: language.id,
    });
    authStore.user = response.data.user;
    userStore.setUser(response.data.user);
    localStorage.setItem('chat_app_user', JSON.stringify(response.data.user));
    // Solo cambia el idioma al que se traducen los mensajes: las etiquetas siguen al navegador
    snackbar?.show({ text: t('settings.translationLanguageChanged', { language: currentLanguageName.value }), color: 'success' });
  } catch (error) {
    console.error('Error al cambiar idioma:', error);
    snackbar?.error(t('settings.translationLanguageError'));
  }
};

const canOpenAdminPanel = computed(() => ['superadmin', 'org_admin'].includes(authStore.user?.role));

const logout = async () => {
  try {
    await authStore.logout();
    router.push({ name: 'login' });
  } catch (error) {
    console.error('Error al cerrar sesión:', error);
  }
};

// Foto del grupo o del otro participante; sin foto se muestran iniciales
const getConversationAvatar = (conversation) => {
  if (conversation.type === 'group') return conversation.avatar_url || '';
  return getOtherUser(conversation, currentUser.value?.id)?.avatar_url || '';
};

const lastMessageText = (conversation) => {
  const message = conversation.lastMessage || conversation.last_message;
  if (!message) return '';
  if (message.is_deleted) return `🚫 ${t('chat.messageDeleted')}`;
  return getMessagePreview(message);
};

const truncateMessage = (message) => {
  if (!message) return '';
  if (message.length > 40) {
    return message.substring(0, 40) + '...';
  }
  return message;
};

const formatTime = (dateString) => {
  if (!dateString) return '';
  const date = new Date(dateString);
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

// ============================================
// MONTAJE
// ============================================

onMounted(() => {
  conversationStore.initialize();
  translationStore.initialize();
  userStore.fetchSettings(authStore.user?.id).catch((error) => {
    console.error('Error al cargar preferencias:', error);
  });
});
</script>

<style lang="scss" scoped>
// Área principal: ocupa exactamente el alto de la ventana (menos la app-bar)
// para que el scroll ocurra dentro de cada vista y no en la página.
.app-main {
  height: 100vh;
  height: 100dvh;
  background-color: var(--app-bg);
}

.app-main__content {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;

  // En el chat, el scroll lo maneja la lista de mensajes
  &.is-chat {
    overflow: hidden;
  }

  > :deep(*) {
    flex: 1 1 auto;
    min-height: 0;
  }
}

// Posición del botón flotante
.fixed-bottom-right {
  position: fixed;
  bottom: 24px;
  right: 24px;
  z-index: 100;
}

// Transiciones para el drawer
:deep(.v-navigation-drawer) {
  transition: transform 0.3s ease, width 0.3s ease;
}

// Estilos para los items de la lista
:deep(.v-navigation-drawer .v-list-item) {
  border-radius: var(--app-radius-sm);
}

:deep(.v-navigation-drawer .v-list-item--active) {
  color: rgb(var(--v-theme-primary));
  font-weight: 500;
}

// Estilos para el avatar en el drawer
:deep(.v-list-item-avatar) {
  border-radius: 4px;
}

// Estilos para el subheader
:deep(.v-list-subheader) {
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03125em;
  color: var(--app-text-muted);
}

// Estilos para el botón de nueva conversación
:deep(.v-btn--block) {
  margin-top: 8px;
}
</style>
