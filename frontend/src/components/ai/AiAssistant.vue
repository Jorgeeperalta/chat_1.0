<!--
 * @file AiAssistant.vue
 * @description Botón flotante y chat con "Converxar IA": tutor de idiomas y ayuda de la app.
 * Se muestra solo en Inicio y Aprender (ver AppLayout). La conversación vive en aiAssistantStore.
-->
<template>
  <v-btn
    v-if="!ai.open"
    class="ai-fab"
    :class="{ 'ai-fab--stacked': stacked }"
    color="secondary"
    icon="mdi-creation"
    size="large"
    elevation="6"
    :aria-label="$t('ai.open')"
    :title="$t('ai.open')"
    data-test="ai-fab"
    @click="ai.openPanel()"
  />

  <v-dialog
    :model-value="ai.open"
    :fullscreen="mobile"
    max-width="480"
    scrollable
    @update:model-value="value => !value && ai.closePanel()"
  >
    <v-card class="ai-panel" data-test="ai-panel">
      <v-toolbar density="comfortable" color="secondary">
        <v-avatar class="ml-3" size="32" color="white">
          <v-icon icon="mdi-creation" color="secondary" size="20" />
        </v-avatar>
        <v-toolbar-title class="ml-3">
          <div class="ai-title">{{ $t('ai.title') }}</div>
          <div class="ai-subtitle">{{ $t('ai.subtitle') }}</div>
        </v-toolbar-title>
        <v-btn
          icon="mdi-broom"
          :disabled="!ai.messages.length || ai.sending"
          :aria-label="$t('ai.newConversation')"
          :title="$t('ai.newConversation')"
          data-test="ai-clear"
          @click="ai.clear()"
        />
        <v-btn icon="mdi-close" :aria-label="$t('ai.close')" @click="ai.closePanel()" />
      </v-toolbar>

      <v-card-text ref="scroller" class="ai-messages">
        <div v-if="ai.loading && !ai.messages.length" class="ai-state">
          <v-progress-circular indeterminate color="secondary" />
        </div>

        <!-- Bienvenida y sugerencias -->
        <div v-else-if="!ai.messages.length" class="ai-welcome">
          <v-icon icon="mdi-creation" size="40" color="secondary" />
          <p class="text-body-1 font-weight-medium mt-2">{{ $t('ai.welcomeTitle') }}</p>
          <p class="text-body-2 text-medium-emphasis">{{ $t('ai.welcomeText') }}</p>
          <div class="ai-suggestions">
            <v-chip
              v-for="suggestion in suggestions"
              :key="suggestion"
              variant="outlined"
              color="secondary"
              :disabled="ai.sending || ai.limitReached"
              data-test="ai-suggestion"
              @click="send(suggestion)"
            >
              {{ suggestion }}
            </v-chip>
          </div>
        </div>

        <div
          v-for="message in ai.messages"
          :key="message.id"
          class="ai-message"
          :class="`ai-message--${message.role}`"
          data-test="ai-message"
        >
          <div class="ai-bubble" :class="{ 'is-pending': message.pending }">
            <AiMessageContent v-if="message.role === 'assistant'" :text="message.content" />
            <span v-else class="ai-user-text">{{ message.content }}</span>
          </div>
        </div>

        <div v-if="ai.sending" class="ai-message ai-message--assistant" role="status">
          <div class="ai-bubble ai-typing" :aria-label="$t('ai.thinking')">
            <span /><span /><span />
          </div>
        </div>
      </v-card-text>

      <v-alert
        v-if="errorText"
        type="error"
        variant="tonal"
        density="compact"
        class="mx-3 mb-2"
        data-test="ai-error"
      >
        {{ errorText }}
      </v-alert>

      <div class="ai-composer">
        <div v-if="ai.limitReached" class="ai-limit" data-test="ai-limit">
          {{ $t('ai.limitReached', { time: resetTime }) }}
        </div>
        <template v-else>
          <v-textarea
            v-model="draft"
            :placeholder="$t('ai.placeholder')"
            :maxlength="MAX_AI_MESSAGE_LENGTH"
            :disabled="ai.sending"
            rows="1"
            max-rows="4"
            auto-grow
            hide-details
            variant="solo-filled"
            flat
            density="comfortable"
            data-test="ai-input"
            @keydown.enter.exact.prevent="send()"
          />
          <v-btn
            icon="mdi-send"
            color="secondary"
            variant="flat"
            :disabled="!draft.trim() || ai.sending"
            :aria-label="$t('ai.send')"
            data-test="ai-send"
            @click="send()"
          />
        </template>
      </div>
      <div v-if="ai.usage && !ai.limitReached" class="ai-usage" data-test="ai-usage">
        {{ $t('ai.remaining', { count: ai.usage.remaining, limit: ai.usage.limit }) }}
      </div>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { ref, computed, watch, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import { useAiAssistantStore, MAX_AI_MESSAGE_LENGTH } from '@/stores/aiAssistantStore';
import AiMessageContent from './AiMessageContent.vue';

defineProps({
  /** En computadora hay otro botón flotante (nueva conversación): este va arriba */
  stacked: { type: Boolean, default: false },
});

const { t, tm, rt, locale } = useI18n();
const { smAndDown: mobile } = useDisplay();
const ai = useAiAssistantStore();

const draft = ref('');
const scroller = ref(null);

const suggestions = computed(() => (tm('ai.suggestions') || []).map(item => (typeof item === 'string' ? item : rt(item))));

const ERRORS = {
  daily_limit: 'ai.errors.dailyLimit',
  ai_unavailable: 'ai.errors.unavailable',
  too_many: 'ai.errors.tooMany',
  too_long: 'ai.errors.tooLong',
};
const errorText = computed(() => {
  if (!ai.error || ai.error === 'daily_limit') return '';
  return t(ERRORS[ai.error] || 'ai.errors.generic');
});

const resetTime = computed(() => {
  if (!ai.usage?.resets_at) return '';
  return new Date(ai.usage.resets_at).toLocaleTimeString(locale.value, { hour: '2-digit', minute: '2-digit' });
});

const scrollToBottom = async () => {
  await nextTick();
  const element = scroller.value?.$el || scroller.value;
  if (element) element.scrollTop = element.scrollHeight;
};

const send = async (text) => {
  const content = (text ?? draft.value).trim();
  if (!content) return;
  if (text === undefined) draft.value = '';
  const sent = await ai.send(content);
  // Si falló, el texto vuelve al campo para reintentar
  if (!sent && text === undefined && !draft.value) draft.value = content;
};

watch(() => [ai.messages.length, ai.sending, ai.open], scrollToBottom);
</script>

<style scoped>
.ai-fab {
  position: fixed;
  right: 20px;
  bottom: calc(20px + env(safe-area-inset-bottom));
  z-index: 100;
}

/* Arriba del botón "Nueva conversación" (computadora) */
.ai-fab--stacked {
  right: 28px;
  bottom: 96px;
}

.ai-panel {
  display: flex;
  flex-direction: column;
}

@media (min-width: 960px) {
  .ai-panel {
    height: min(680px, 85vh);
  }
}

.ai-title {
  font-size: 1rem;
  font-weight: 600;
  line-height: 1.2;
}

.ai-subtitle {
  font-size: 0.75rem;
  opacity: 0.85;
  line-height: 1.2;
}

.ai-messages {
  flex: 1 1 auto;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px 12px !important;
}

.ai-state,
.ai-welcome {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 24px 8px;
}

.ai-suggestions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
}

.ai-message {
  display: flex;
}

.ai-message--user {
  justify-content: flex-end;
}

.ai-bubble {
  max-width: 85%;
  padding: 8px 12px;
  border-radius: 16px;
  font-size: 0.95rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.ai-message--assistant .ai-bubble {
  border-bottom-left-radius: 4px;
  background: rgba(var(--v-theme-secondary), 0.1);
}

.ai-message--user .ai-bubble {
  border-bottom-right-radius: 4px;
  color: rgb(var(--v-theme-on-primary));
  background: rgb(var(--v-theme-primary));
}

.ai-bubble.is-pending {
  opacity: 0.7;
}

.ai-user-text {
  white-space: pre-wrap;
}

.ai-typing {
  display: inline-flex;
  gap: 4px;
  padding: 12px 14px;
}

.ai-typing span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgb(var(--v-theme-secondary));
  animation: ai-bounce 1.2s infinite ease-in-out;
}

.ai-typing span:nth-child(2) {
  animation-delay: 0.15s;
}

.ai-typing span:nth-child(3) {
  animation-delay: 0.3s;
}

@keyframes ai-bounce {
  0%, 80%, 100% { opacity: 0.3; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-4px); }
}

.ai-composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 8px 12px 4px;
  border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}

.ai-limit {
  flex: 1;
  padding: 8px 4px;
  font-size: 0.9rem;
  text-align: center;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.ai-usage {
  padding: 0 16px calc(8px + env(safe-area-inset-bottom));
  font-size: 0.75rem;
  text-align: right;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}
</style>
