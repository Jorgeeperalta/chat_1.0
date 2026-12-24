<!--
 * @file ReportDialog.vue
 * @description Denunciar un mensaje o a un usuario: motivo, comentario opcional y, si se quiere,
 * bloquear también a la persona. La denuncia es anónima para el denunciado; los administradores
 * ven una copia del mensaje.
-->
<template>
  <v-dialog :model-value="modelValue" max-width="460" scrollable @update:model-value="value => !value && close()">
    <v-card data-test="report-dialog">
      <v-card-title class="d-flex align-center ga-2">
        <v-icon icon="mdi-flag-outline" color="error" />
        {{ target?.type === 'message' ? $t('moderation.reportMessage') : $t('moderation.reportUser', { name: target?.name || '' }) }}
      </v-card-title>

      <v-card-text>
        <p class="text-subtitle-2 mb-1">{{ $t('moderation.reasonLabel') }}</p>
        <v-radio-group v-model="reason" density="compact" hide-details class="mb-3" data-test="report-reasons">
          <v-radio v-for="code in REASONS" :key="code" :value="code" :label="$t(`moderation.reasons.${code}`)" />
        </v-radio-group>

        <v-textarea
          v-model="comment"
          :label="$t('moderation.comment')"
          :counter="MAX_COMMENT"
          :maxlength="MAX_COMMENT"
          rows="2"
          auto-grow
          density="compact"
          data-test="report-comment"
        />

        <v-checkbox
          v-if="target?.userId && !blockStore.isBlocked(target.userId)"
          v-model="alsoBlock"
          :label="$t('moderation.alsoBlock', { name: target?.name || '' })"
          density="compact"
          hide-details
          data-test="report-also-block"
        />

        <p class="text-caption text-medium-emphasis mt-2">{{ $t('moderation.privacyHint') }}</p>
      </v-card-text>

      <v-card-actions>
        <v-spacer />
        <v-btn variant="text" @click="close">{{ $t('common.cancel') }}</v-btn>
        <v-btn color="error" variant="flat" :disabled="!reason" :loading="sending" data-test="report-send" @click="send">
          {{ $t('moderation.send') }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { ref, watch, inject } from 'vue';
import { useI18n } from 'vue-i18n';
import api from '@/services/api';
import { useBlockStore } from '@/stores/blockStore';

const REASONS = ['spam', 'harassment', 'sexual', 'violence', 'hate', 'impersonation', 'other'];
const MAX_COMMENT = 500;

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  /** { type: 'message'|'user', messageId?, userId, name, user? } */
  target: { type: Object, default: null },
});
const emit = defineEmits(['update:modelValue', 'reported']);

const { t } = useI18n();
const snackbar = inject('snackbar', null);
const blockStore = useBlockStore();

const reason = ref(null);
const comment = ref('');
const alsoBlock = ref(false);
const sending = ref(false);

const close = () => emit('update:modelValue', false);

const ERRORS = ['already_reported', 'too_many'];

const send = async () => {
  if (!reason.value || !props.target || sending.value) return;
  sending.value = true;
  try {
    await api.post('/api/reports', {
      type: props.target.type,
      ...(props.target.type === 'message' ? { message_id: props.target.messageId } : { user_id: props.target.userId }),
      reason: reason.value,
      comment: comment.value.trim() || null,
    }, { silent: true });
    if (alsoBlock.value && props.target.userId) {
      await blockStore.block({ ...(props.target.user || {}), id: props.target.userId }).catch(() => {});
    }
    snackbar?.success?.(t('moderation.sent'));
    emit('reported');
    close();
  } catch (error) {
    const code = error?.response?.data?.error;
    snackbar?.error?.(t(ERRORS.includes(code) ? `moderation.errors.${code}` : 'moderation.errors.generic'));
  } finally {
    sending.value = false;
  }
};

watch(() => props.modelValue, (open) => {
  if (!open) return;
  reason.value = null;
  comment.value = '';
  alsoBlock.value = false;
});
</script>
