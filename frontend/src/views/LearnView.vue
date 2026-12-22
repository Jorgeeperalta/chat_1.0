<!--
 * @file LearnView.vue
 * @description Sala "Aprender": digo o escribo algo en mi idioma y lo veo traducido al idioma que
 * estoy aprendiendo, frase por frase, con una guía para pronunciarlo y una voz que lo dice
 * (misma vista que el Modo práctica). Queda un historial propio para repasar.
 * API: GET/POST /api/learn, DELETE /api/learn/:id
-->
<template>
  <div class="learn-view">
    <div class="learn-content">
      <div class="learn-header">
        <h1 class="text-h5 font-weight-bold">
          <v-icon icon="mdi-school-outline" start />
          {{ $t('learn.title') }}
        </h1>
      </div>
      <p class="text-body-2 text-medium-emphasis px-1 mb-4">{{ $t('learn.intro') }}</p>

      <!-- Qué quiero decir y en qué idioma -->
      <v-card class="learn-input" variant="outlined">
        <v-card-text>
          <v-select
            v-model="language"
            :items="languageOptions"
            item-title="title"
            item-value="value"
            :label="$t('learn.language')"
            density="compact"
            variant="outlined"
            hide-details
            prepend-inner-icon="mdi-translate"
            class="mb-4"
          />

          <div v-if="recording" class="learn-recording" role="status">
            <span class="recording-dot" />
            <span>{{ $t('learn.recording') }} {{ formatElapsed(elapsed) }}</span>
          </div>
          <v-textarea
            v-else
            v-model="text"
            :label="$t('learn.textLabel')"
            :placeholder="$t('learn.textPlaceholder')"
            :counter="MAX_TEXT_LENGTH"
            :maxlength="MAX_TEXT_LENGTH"
            :disabled="sending"
            rows="2"
            auto-grow
            variant="outlined"
            density="comfortable"
            @keydown.enter.exact.prevent="sendText"
          />

          <div class="learn-buttons">
            <v-btn
              :color="recording ? 'error' : 'primary'"
              :variant="recording ? 'flat' : 'tonal'"
              :prepend-icon="recording ? 'mdi-stop' : 'mdi-microphone'"
              :disabled="sending || !language"
              data-test="record"
              @click="toggleRecording"
            >
              {{ recording ? $t('learn.stopRecording') : $t('learn.record') }}
            </v-btn>
            <v-btn
              v-if="recording"
              variant="text"
              data-test="cancel-recording"
              @click="cancelRecording"
            >
              {{ $t('common.cancel') }}
            </v-btn>
            <v-spacer />
            <v-btn
              v-if="!recording"
              color="primary"
              variant="flat"
              append-icon="mdi-send"
              :disabled="!text.trim() || !language"
              :loading="sending"
              data-test="send-text"
              @click="sendText"
            >
              {{ $t('learn.translate') }}
            </v-btn>
          </div>
        </v-card-text>
      </v-card>

      <!-- Resultado -->
      <div v-if="sending" class="learn-state">
        <v-progress-circular indeterminate color="primary" />
        <span>{{ $t('learn.working') }}</span>
      </div>

      <v-alert
        v-else-if="error"
        type="error"
        variant="tonal"
        class="mt-4"
        closable
        data-test="error"
        @click:close="error = ''"
      >
        {{ error }}
      </v-alert>

      <section v-if="current && !sending" class="learn-result" data-test="result">
        <div class="learn-result-header">
          <v-chip size="small" color="primary" variant="tonal" prepend-icon="mdi-translate">
            {{ languageName(current.language) }}
          </v-chip>
          <v-spacer />
          <v-btn
            icon="mdi-close"
            size="small"
            variant="text"
            :aria-label="$t('practice.close')"
            @click="current = null"
          />
        </div>
        <PracticeSegments
          :key="current.id"
          :segments="current.segments || []"
          :audio-url="current.audio_url || ''"
          mode="learn"
        />
      </section>

      <!-- Historial -->
      <section class="learn-history">
        <h2 class="text-subtitle-1 font-weight-bold px-1 mb-2">{{ $t('learn.history') }}</h2>

        <div v-if="loadingHistory && !items.length" class="text-center py-6">
          <v-progress-circular indeterminate color="primary" size="28" />
        </div>
        <p v-else-if="!items.length" class="text-body-2 text-medium-emphasis px-1">
          {{ $t('learn.emptyHistory') }}
        </p>

        <v-list v-else lines="two" bg-color="transparent" class="py-0">
          <v-list-item
            v-for="item in items"
            :key="item.id"
            :active="current?.id === item.id"
            rounded="lg"
            data-test="history-item"
            @click="open(item)"
          >
            <template #prepend>
              <v-icon :icon="item.source_type === 'audio' ? 'mdi-microphone' : 'mdi-text'" />
            </template>
            <v-list-item-title>{{ firstTranslation(item) }}</v-list-item-title>
            <v-list-item-subtitle>
              {{ item.source_text }} · {{ languageName(item.language) }} · {{ formatDate(item.created_at) }}
            </v-list-item-subtitle>
            <template #append>
              <v-btn
                icon="mdi-delete-outline"
                size="small"
                variant="text"
                :aria-label="$t('learn.delete')"
                data-test="delete"
                @click.stop="remove(item)"
              />
            </template>
          </v-list-item>
        </v-list>

        <div v-if="hasMore" class="text-center mt-2">
          <v-btn variant="text" :loading="loadingHistory" @click="loadHistory(true)">
            {{ $t('learn.loadMore') }}
          </v-btn>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, inject } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import { useTranslationStore } from '@/stores/translationStore';
import { useAudioRecorder } from '@/composables/useAudioRecorder';
import PracticeSegments from '@/components/chat/PracticeSegments.vue';

const MAX_TEXT_LENGTH = 500; // igual que el servidor (learnService.MAX_TEXT_LENGTH)
const HISTORY_PAGE = 30;
const MIN_RECORDING_MS = 700;
const LANGUAGE_KEY = 'learn.language';

const { t, locale } = useI18n();
const snackbar = inject('snackbar', null);
const authStore = useAuthStore();
const translationStore = useTranslationStore();

const language = ref(null);
const text = ref('');
const sending = ref(false);
const error = ref('');
const current = ref(null);
const items = ref([]);
const loadingHistory = ref(false);
const hasMore = ref(false);

const ERRORS = {
  no_speech: 'learn.errors.noSpeech',
  empty: 'learn.errors.empty',
  too_long: 'learn.errors.tooLong',
  too_many: 'learn.errors.tooMany',
  invalid_audio: 'learn.errors.invalidAudio',
  practice_unavailable: 'practice.unavailable',
  practice_generation_failed: 'practice.unavailable',
};
const RECORDER_ERRORS = {
  unsupported: 'learn.errors.micUnsupported',
  insecure: 'chat.voice.needsHttps',
  denied: 'learn.errors.micDenied',
  failed: 'learn.errors.micFailed',
};

const languageOptions = computed(() => translationStore.languages
  .filter(item => item.is_active !== false)
  .map(item => ({ value: item.code, title: item.native_name || item.name })));

const languageName = (code) => languageOptions.value.find(option => option.value === code)?.title || code || '';

const ownLanguageCode = () => {
  const user = authStore.user;
  const id = Number(user?.native_language_id || user?.preferred_language_id);
  return user?.nativeLanguage?.code
    || translationStore.languages.find(item => item.id === id)?.code
    || null;
};

// Por defecto, un idioma distinto del mío (inglés, o español si ya hablo inglés)
const defaultLanguage = () => {
  const saved = localStorage.getItem(LANGUAGE_KEY);
  const available = languageOptions.value.map(option => option.value);
  if (saved && available.includes(saved)) return saved;
  const own = ownLanguageCode();
  return [own === 'en' ? 'es' : 'en', ...available].find(code => code !== own && available.includes(code)) || null;
};

watch(language, (code) => {
  if (code) localStorage.setItem(LANGUAGE_KEY, code);
});

const showError = (e) => {
  const code = e?.response?.data?.error;
  error.value = t(ERRORS[code] || 'learn.errors.generic');
};

const formatElapsed = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
const formatDate = (value) => {
  if (!value) return '';
  return new Date(value).toLocaleString(locale.value, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const firstTranslation = (item) => (item.segments || []).map(segment => segment.translation).filter(Boolean).join(' ')
  || item.source_text;

/** Envía la práctica al servidor y la muestra arriba del historial */
const submit = async (payload) => {
  sending.value = true;
  error.value = '';
  current.value = null;
  try {
    // api manda JSON por defecto: con ese encabezado axios convierte el FormData en JSON y el audio
    // llega vacío. Transcribir, traducir y generar las voces puede pasar los 30 s por defecto.
    const isForm = payload instanceof FormData;
    const { data } = await api.post('/api/learn', payload, {
      silent: true,
      timeout: 2 * 60 * 1000,
      ...(isForm && { headers: { 'Content-Type': 'multipart/form-data' } }),
    });
    current.value = data.item;
    items.value = [data.item, ...items.value.filter(item => item.id !== data.item.id)];
    return true;
  } catch (e) {
    showError(e);
    return false;
  } finally {
    sending.value = false;
  }
};

const sendText = async () => {
  const value = text.value.trim();
  if (!value || !language.value || sending.value) return;
  if (await submit({ language: language.value, text: value })) text.value = '';
};

const sendAudio = async ({ file, durationMs }) => {
  if (!file || durationMs < MIN_RECORDING_MS) {
    snackbar?.show?.({ text: t('learn.tooShort'), color: 'info' });
    return;
  }
  const form = new FormData();
  form.append('language', language.value);
  form.append('audio', file, file.name);
  await submit(form);
};

const { recording, elapsed, error: recorderError, start, stop, cancel } = useAudioRecorder({ onAutoStop: sendAudio });

const toggleRecording = async () => {
  if (recording.value) {
    sendAudio(await stop());
    return;
  }
  error.value = '';
  if (!(await start())) error.value = t(RECORDER_ERRORS[recorderError.value] || 'learn.errors.micFailed');
};

const cancelRecording = () => cancel();

const open = (item) => {
  error.value = '';
  current.value = item;
  document.querySelector('.learn-view')?.scrollTo?.({ top: 0, behavior: 'smooth' });
};

const remove = async (item) => {
  try {
    await api.delete(`/api/learn/${item.id}`, { silent: true });
    items.value = items.value.filter(other => other.id !== item.id);
    if (current.value?.id === item.id) current.value = null;
  } catch (e) {
    showError(e);
  }
};

const loadHistory = async (more = false) => {
  loadingHistory.value = true;
  try {
    const before = more && items.value.length ? items.value[items.value.length - 1].id : undefined;
    const { data } = await api.get('/api/learn', { params: before ? { before } : {}, silent: true });
    items.value = more ? [...items.value, ...data.items] : data.items;
    hasMore.value = data.items.length === HISTORY_PAGE;
  } catch (e) {
    showError(e);
  } finally {
    loadingHistory.value = false;
  }
};

onMounted(async () => {
  loadHistory();
  if (!translationStore.languages.length) await translationStore.fetchLanguages().catch(() => {});
  language.value = defaultLanguage();
});
</script>

<style scoped>
.learn-view {
  height: 100%;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
}

.learn-content {
  max-width: 760px;
  margin: 0 auto;
  padding: 16px 12px 88px;
}

.learn-header {
  display: flex;
  align-items: center;
  padding: 4px;
}

.learn-input {
  border-radius: 16px;
}

.learn-buttons {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.learn-recording {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 64px;
  margin-bottom: 16px;
  font-weight: 600;
  color: rgb(var(--v-theme-error));
}

.recording-dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: rgb(var(--v-theme-error));
  animation: pulse 1s ease-in-out infinite;
}

@keyframes pulse {
  50% { opacity: 0.3; }
}

.learn-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 8px;
  text-align: center;
}

.learn-result {
  margin-top: 16px;
}

.learn-result-header {
  display: flex;
  align-items: center;
  margin-bottom: 8px;
}

.learn-history {
  margin-top: 28px;
}
</style>
