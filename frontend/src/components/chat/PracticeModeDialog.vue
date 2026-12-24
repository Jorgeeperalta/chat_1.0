<!--
 * @file PracticeModeDialog.vue
 * @description Modo práctica de una nota de voz: frase por frase, el original (con su audio),
 * la traducción al idioma elegido y una guía para pronunciarlo y repetirlo en voz alta.
 * Lo genera el servidor (POST /api/messages/:id/practice) una vez por nota e idioma.
-->
<template>
  <v-dialog
    :model-value="modelValue"
    :fullscreen="mobile"
    max-width="640"
    scrollable
    @update:model-value="close"
  >
    <v-card class="practice-dialog">
      <v-toolbar density="comfortable" color="primary">
        <v-toolbar-title>
          <v-icon icon="mdi-school-outline" start />
          {{ $t('practice.title') }}
        </v-toolbar-title>
        <v-btn icon="mdi-close" :aria-label="$t('practice.close')" @click="close(false)" />
      </v-toolbar>

      <div class="practice-controls px-4 pt-4">
        <v-select
          v-model="language"
          :items="languageOptions"
          item-title="title"
          item-value="value"
          :label="$t('practice.language')"
          density="compact"
          variant="outlined"
          hide-details
          prepend-inner-icon="mdi-translate"
        />
        <p class="text-caption text-medium-emphasis mt-2">{{ $t('practice.hint') }}</p>
      </div>

      <v-card-text class="practice-body">
        <div v-if="loading" class="practice-state">
          <v-progress-circular indeterminate color="primary" />
          <span>{{ $t('practice.loading') }}</span>
        </div>

        <div v-else-if="error" class="practice-state">
          <v-icon icon="mdi-alert-circle-outline" color="error" size="32" />
          <span>{{ error }}</span>
          <v-btn variant="tonal" color="primary" @click="load">{{ $t('practice.retry') }}</v-btn>
        </div>

        <PracticeSegments
          v-else
          ref="segmentsList"
          :segments="segments"
          :audio-url="audioUrl"
          mode="practice"
        />
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import api from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import { useTranslationStore } from '@/stores/translationStore';
import PracticeSegments from './PracticeSegments.vue';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** Nota de voz: id y audio_url (el audio original, no la traducción hablada) */
  message: { type: Object, required: true },
});
const emit = defineEmits(['update:modelValue']);

const { t } = useI18n();
const { smAndDown: mobile } = useDisplay();
const authStore = useAuthStore();
const translationStore = useTranslationStore();

const audioUrl = computed(() => props.message.audio_url || '');
const segmentsList = ref(null);
const stop = () => segmentsList.value?.stop();

const languageOptions = computed(() => translationStore.languages
  .filter(language => language.is_active !== false)
  .map(language => ({ value: language.code, title: language.native_name || language.name })));

// Por defecto, el idioma del usuario (el que lee): escucho el original y leo en mi idioma
const ownLanguageCode = () => {
  const user = authStore.user;
  const id = Number(user?.preferred_language_id || user?.native_language_id);
  return user?.preferredLanguage?.code
    || translationStore.languages.find(language => language.id === id)?.code
    || 'en';
};

const language = ref(null);
const segments = ref([]);
const loading = ref(false);
const error = ref('');
const cache = new Map();

const ERRORS = {
  no_transcription: 'practice.noTranscription',
  practice_unavailable: 'practice.unavailable',
  practice_generation_failed: 'practice.unavailable',
  too_many: 'learn.errors.tooMany',
};

const load = async () => {
  if (!language.value) return;
  stop();
  error.value = '';
  if (cache.has(language.value)) {
    segments.value = cache.get(language.value);
    return;
  }
  loading.value = true;
  const requested = language.value;
  try {
    // Puede transcribir la nota y generar la práctica: más que los 30 s por defecto
    const { data } = await api.post(`/api/messages/${props.message.id}/practice`, { language: requested }, { timeout: 2 * 60 * 1000 });
    cache.set(requested, data.practice.segments);
    if (language.value === requested) segments.value = data.practice.segments;
  } catch (e) {
    const code = e.response?.data?.error;
    error.value = t(ERRORS[code] || 'practice.error');
    segments.value = [];
  } finally {
    loading.value = false;
  }
};

const close = (value) => {
  if (value) return;
  stop();
  emit('update:modelValue', false);
};

// Antes que el de abajo: al abrir se fija el idioma y este watcher ya tiene que existir
watch(language, load);

watch(() => props.modelValue, async (open) => {
  if (!open) return;
  if (!translationStore.languages.length) await translationStore.fetchLanguages().catch(() => {});
  if (!language.value) language.value = ownLanguageCode();
  else load();
}, { immediate: true });
</script>

<style scoped>
.practice-body {
  min-height: 200px;
}

.practice-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 8px;
  text-align: center;
}

</style>
