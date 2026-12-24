<!--
 * @file CreatePollDialog.vue
 * @description Crear una encuesta en un grupo: pregunta, de 2 a 10 opciones, voto anónimo (sí por
 * defecto) y cierre automático opcional. Se escribe en el idioma propio: el servidor la traduce
 * para cada integrante.
-->
<template>
  <v-dialog
    :model-value="modelValue"
    :fullscreen="mobile"
    max-width="520"
    scrollable
    @update:model-value="value => !value && close()"
  >
    <v-card data-test="create-poll">
      <v-toolbar density="comfortable" color="primary">
        <v-toolbar-title>
          <v-icon icon="mdi-poll" start />
          {{ $t('poll.newTitle') }}
        </v-toolbar-title>
        <v-btn icon="mdi-close" :aria-label="$t('common.cancel')" @click="close" />
      </v-toolbar>

      <v-card-text class="pt-4">
        <v-textarea
          v-model="question"
          :label="$t('poll.question')"
          :placeholder="$t('poll.questionPlaceholder')"
          :counter="POLL_LIMITS.question"
          :maxlength="POLL_LIMITS.question"
          rows="2"
          auto-grow
          data-test="poll-question-input"
        />

        <p class="text-subtitle-2 mb-2">{{ $t('poll.options') }}</p>
        <div v-for="(option, index) in options" :key="option.key" class="poll-option-row">
          <v-text-field
            v-model="option.text"
            :label="$t('poll.option', { n: index + 1 })"
            :maxlength="POLL_LIMITS.option"
            :error-messages="duplicateIndexes.has(index) ? $t('poll.errors.duplicate') : []"
            density="compact"
            hide-details="auto"
            data-test="poll-option-input"
          />
          <v-btn
            icon="mdi-close"
            size="small"
            variant="text"
            :disabled="options.length <= POLL_LIMITS.minOptions"
            :aria-label="$t('poll.removeOption')"
            data-test="poll-remove-option"
            @click="removeOption(index)"
          />
        </div>
        <v-btn
          v-if="options.length < POLL_LIMITS.maxOptions"
          variant="text"
          prepend-icon="mdi-plus"
          class="mb-2"
          data-test="poll-add-option"
          @click="addOption"
        >
          {{ $t('poll.addOption') }}
        </v-btn>

        <v-switch
          v-model="anonymous"
          color="primary"
          :label="$t('poll.anonymous')"
          :hint="anonymous ? $t('poll.anonymousHint') : $t('poll.publicHint')"
          persistent-hint
          inset
          class="mb-3"
          data-test="poll-anonymous"
        />

        <v-text-field
          v-model="closesAt"
          type="datetime-local"
          :label="$t('poll.closesAtLabel')"
          :min="minCloseDate"
          :error-messages="closesAtError ? $t('poll.errors.closesPast') : []"
          clearable
          density="compact"
          prepend-inner-icon="mdi-clock-outline"
          data-test="poll-closes-at"
        />
        <p class="text-caption text-medium-emphasis">{{ $t('poll.translationHint') }}</p>
      </v-card-text>

      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="close">{{ $t('common.cancel') }}</v-btn>
        <v-btn
          color="primary"
          variant="flat"
          :disabled="!isValid"
          :loading="saving"
          data-test="poll-publish"
          @click="publish"
        >
          {{ $t('poll.publish') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { ref, computed, watch, inject } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplay } from 'vuetify';
import { usePollStore, POLL_LIMITS } from '@/stores/pollStore';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  conversationId: { type: [Number, String], required: true },
});
const emit = defineEmits(['update:modelValue', 'created']);

const { t } = useI18n();
const { smAndDown: mobile } = useDisplay();
const snackbar = inject('snackbar', null);
const pollStore = usePollStore();

let nextKey = 0;
const newOption = () => ({ key: nextKey++, text: '' });

const question = ref('');
const options = ref([newOption(), newOption()]);
const anonymous = ref(true);
const closesAt = ref('');
const saving = ref(false);

const reset = () => {
  question.value = '';
  options.value = [newOption(), newOption()];
  anonymous.value = true;
  closesAt.value = '';
};

const addOption = () => {
  if (options.value.length < POLL_LIMITS.maxOptions) options.value.push(newOption());
};
const removeOption = (index) => {
  if (options.value.length > POLL_LIMITS.minOptions) options.value.splice(index, 1);
};

const trimmedOptions = computed(() => options.value.map(option => option.text.trim()));
const duplicateIndexes = computed(() => {
  const seen = new Map();
  const duplicates = new Set();
  trimmedOptions.value.forEach((text, index) => {
    if (!text) return;
    const key = text.toLowerCase();
    if (seen.has(key)) {
      duplicates.add(index);
      duplicates.add(seen.get(key));
    } else {
      seen.set(key, index);
    }
  });
  return duplicates;
});

// "2026-12-23T18:30" en hora local, para el mínimo del selector
const toLocalInput = (date) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
const minCloseDate = computed(() => toLocalInput(new Date(Date.now() + 60 * 1000)));
const closesAtError = computed(() => Boolean(closesAt.value) && new Date(closesAt.value).getTime() <= Date.now());

const isValid = computed(() => {
  const text = question.value.trim();
  return Boolean(text) && text.length <= POLL_LIMITS.question
    && trimmedOptions.value.length >= POLL_LIMITS.minOptions
    && trimmedOptions.value.length <= POLL_LIMITS.maxOptions
    && trimmedOptions.value.every(option => option && option.length <= POLL_LIMITS.option)
    && duplicateIndexes.value.size === 0
    && !closesAtError.value;
});

const ERRORS = {
  duplicate_options: 'poll.errors.duplicate',
  closes_at_in_past: 'poll.errors.closesPast',
  too_many: 'poll.errors.tooMany',
  not_a_member: 'poll.errors.forbidden',
};

const close = () => emit('update:modelValue', false);

const publish = async () => {
  if (!isValid.value || saving.value) return;
  saving.value = true;
  try {
    const result = await pollStore.createPoll(props.conversationId, {
      question: question.value.trim(),
      options: trimmedOptions.value,
      anonymous: anonymous.value,
      // datetime-local es hora local: se manda en UTC
      closes_at: closesAt.value ? new Date(closesAt.value).toISOString() : null,
    });
    emit('created', result);
    reset();
    close();
  } catch (error) {
    const code = error?.response?.data?.error;
    snackbar?.error?.(t(ERRORS[code] || 'poll.errors.generic'));
  } finally {
    saving.value = false;
  }
};

watch(() => props.modelValue, (open) => { if (open && !saving.value) reset(); });
</script>

<style scoped>
.poll-option-row {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 8px;
}
</style>
