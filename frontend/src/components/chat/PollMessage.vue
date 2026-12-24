<!--
 * @file PollMessage.vue
 * @description Encuesta dentro del chat del grupo: pregunta y opciones en el idioma del usuario.
 * Si no votó y está abierta, elige una opción y vota (el voto no se cambia). Si votó o cerró, ve
 * los resultados (barras y porcentajes) que se actualizan en vivo. En las no anónimas, tocar una
 * opción muestra quién la votó. Menú: cerrar o eliminar, según permisos.
-->
<template>
  <div class="poll" data-test="poll" @click.stop>
    <div v-if="!poll && loading" class="poll__state">
      <v-progress-circular indeterminate size="22" width="2" />
    </div>

    <div v-else-if="!poll" class="poll__state">
      <span>{{ $t('poll.errors.load') }}</span>
      <v-btn size="small" variant="text" @click="load(true)">{{ $t('practice.retry') }}</v-btn>
    </div>

    <template v-else>
      <div class="poll__header">
        <v-icon icon="mdi-poll" size="20" class="poll__icon" />
        <p class="poll__question" data-test="poll-question">{{ poll.question }}</p>
        <v-menu v-if="poll.can_close || poll.can_delete" location="bottom end">
          <template #activator="{ props: menuProps }">
            <v-btn
              v-bind="menuProps"
              icon="mdi-dots-vertical"
              size="x-small"
              variant="text"
              :aria-label="$t('poll.menu')"
              data-test="poll-menu"
            />
          </template>
          <v-list density="compact">
            <v-list-item
              v-if="poll.can_close"
              prepend-icon="mdi-lock-outline"
              :title="$t('poll.close')"
              data-test="poll-close"
              @click="closePoll"
            />
            <v-list-item
              v-if="poll.can_delete"
              prepend-icon="mdi-delete-outline"
              :title="$t('poll.delete')"
              data-test="poll-delete"
              @click="deletePoll"
            />
          </v-list>
        </v-menu>
      </div>

      <div class="poll__meta">
        <span>{{ poll.anonymous ? $t('poll.anonymousBadge') : $t('poll.publicBadge') }}</span>
        <span aria-hidden="true">·</span>
        <span :class="{ 'poll__status--closed': poll.closed }" data-test="poll-status">{{ statusText }}</span>
      </div>

      <!-- Votar: opciones para elegir -->
      <div v-if="canVote" class="poll__choices" role="radiogroup" :aria-label="poll.question">
        <button
          v-for="option in poll.options"
          :key="option.id"
          type="button"
          role="radio"
          class="poll__choice"
          :class="{ 'is-selected': selected === option.id }"
          :aria-checked="selected === option.id"
          :disabled="voting"
          data-test="poll-choice"
          @click="selected = option.id"
        >
          <v-icon :icon="selected === option.id ? 'mdi-radiobox-marked' : 'mdi-radiobox-blank'" size="20" />
          <span>{{ option.text }}</span>
        </button>
        <v-btn
          color="primary"
          variant="flat"
          size="small"
          block
          class="mt-2"
          :disabled="!selected"
          :loading="voting"
          data-test="poll-vote"
          @click="submitVote"
        >
          {{ $t('poll.vote') }}
        </v-btn>
      </div>

      <!-- Resultados -->
      <div v-else class="poll__results">
        <component
          :is="canSeeVoters(option) ? 'button' : 'div'"
          v-for="option in poll.options"
          :key="option.id"
          :type="canSeeVoters(option) ? 'button' : undefined"
          class="poll__result"
          :class="{ 'is-mine': poll.my_option_id === option.id, 'is-clickable': canSeeVoters(option) }"
          data-test="poll-result"
          @click="canSeeVoters(option) && openVoters(option)"
        >
          <div class="poll__result-row">
            <span class="poll__result-text">
              <v-icon v-if="poll.my_option_id === option.id" icon="mdi-check-circle" size="16" color="primary" :aria-label="$t('poll.yourVote')" />
              {{ option.text }}
            </span>
            <span class="poll__percent">{{ option.percent }}%</span>
          </div>
          <v-progress-linear
            :model-value="option.percent"
            :color="poll.my_option_id === option.id ? 'primary' : 'grey'"
            height="6"
            rounded
            bg-opacity="0.15"
          />
        </component>
      </div>

      <div class="poll__footer" data-test="poll-total">{{ $t('poll.votes', { n: poll.total_votes }, poll.total_votes) }}</div>
    </template>

    <!-- Quién votó una opción (solo no anónimas) -->
    <v-dialog v-model="votersOpen" max-width="360" scrollable>
      <v-card>
        <v-card-title class="text-subtitle-1">{{ $t('poll.votersTitle', { option: votersOption?.text || '' }) }}</v-card-title>
        <v-card-text class="pa-0">
          <div v-if="votersLoading" class="poll__state"><v-progress-circular indeterminate size="22" width="2" /></div>
          <v-list v-else density="compact" data-test="poll-voters">
            <v-list-item v-for="voter in voters" :key="voter.id" :title="getUserDisplayName(voter)">
              <template #prepend>
                <v-avatar size="28" class="mr-3" :color="voter.avatar_url ? undefined : getAvatarColor(voter.id)">
                  <v-img v-if="voter.avatar_url" :src="resolveMediaUrl(voter.avatar_url)" cover />
                  <span v-else class="text-caption text-white">{{ getInitials(getUserDisplayName(voter)) }}</span>
                </v-avatar>
              </template>
            </v-list-item>
            <v-list-item v-if="!voters.length" :title="$t('poll.noVoters')" />
          </v-list>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="votersOpen = false">{{ $t('practice.close') }}</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, inject } from 'vue';
import { useI18n } from 'vue-i18n';
import { usePollStore } from '@/stores/pollStore';
import { getAvatarColor, getInitials, getUserDisplayName } from '@/utils/conversationDisplay';
import { resolveMediaUrl } from '@/utils/media';

const props = defineProps({
  conversationId: { type: [Number, String], required: true },
  pollId: { type: [Number, String], required: true },
});

const { t, locale } = useI18n();
const snackbar = inject('snackbar', null);
const pollStore = usePollStore();

const poll = computed(() => pollStore.polls[props.pollId] || null);
const loading = computed(() => Boolean(pollStore.loading[props.pollId]));
const selected = ref(null);
const voting = ref(false);

const votersOpen = ref(false);
const votersOption = ref(null);
const voters = ref([]);
const votersLoading = ref(false);

const ERRORS = {
  already_voted: 'poll.errors.alreadyVoted',
  poll_closed: 'poll.errors.closed',
  poll_has_votes: 'poll.errors.hasVotes',
  forbidden: 'poll.errors.forbidden',
  anonymous_poll: 'poll.errors.forbidden',
};
const showError = (error) => {
  const code = error?.response?.data?.error;
  snackbar?.error?.(t(ERRORS[code] || 'poll.errors.generic'));
};

const canVote = computed(() => poll.value && !poll.value.closed && poll.value.my_option_id === null);
const canSeeVoters = (option) => !poll.value.anonymous && option.votes > 0;

const statusText = computed(() => {
  if (!poll.value) return '';
  if (poll.value.closed) return t('poll.closed');
  if (poll.value.closes_at) {
    const date = new Date(poll.value.closes_at).toLocaleString(locale.value, {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });
    return t('poll.closesOn', { date });
  }
  return t('poll.open');
});

const load = (force = false) => pollStore.fetchPoll(props.conversationId, props.pollId, { force });

const submitVote = async () => {
  if (!selected.value || voting.value) return;
  voting.value = true;
  try {
    await pollStore.vote(props.conversationId, props.pollId, selected.value);
  } catch (error) {
    showError(error);
    // Ya había votado o se cerró: se muestra el estado real
    await load(true);
  } finally {
    voting.value = false;
  }
};

const closePoll = async () => {
  try {
    await pollStore.closePoll(props.conversationId, props.pollId);
  } catch (error) {
    showError(error);
  }
};

const deletePoll = async () => {
  try {
    await pollStore.deletePoll(props.conversationId, props.pollId);
  } catch (error) {
    showError(error);
    await load(true);
  }
};

const openVoters = async (option) => {
  votersOption.value = option;
  votersOpen.value = true;
  votersLoading.value = true;
  voters.value = [];
  try {
    voters.value = await pollStore.fetchVoters(props.conversationId, props.pollId, option.id);
  } catch (error) {
    votersOpen.value = false;
    showError(error);
  } finally {
    votersLoading.value = false;
  }
};

// Cierre automático: al llegar la hora pasa a "Cerrada" y muestra los resultados
let closeTimer = null;
const scheduleClose = () => {
  clearTimeout(closeTimer);
  closeTimer = null;
  const value = poll.value;
  if (!value || value.closed || !value.closes_at) return;
  const wait = new Date(value.closes_at).getTime() - Date.now();
  if (wait <= 0) {
    pollStore.markExpired(value.id);
    return;
  }
  // setTimeout no admite esperas muy largas: si falta más de un día, se vuelve a programar
  closeTimer = setTimeout(scheduleClose, Math.min(wait + 500, 24 * 60 * 60 * 1000));
};
watch(() => [poll.value?.closes_at, poll.value?.closed], scheduleClose);

onMounted(async () => {
  await load();
  scheduleClose();
});
onBeforeUnmount(() => clearTimeout(closeTimer));
</script>

<style scoped>
.poll {
  min-width: min(260px, 70vw);
  max-width: 340px;
}

.poll__state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 12px 4px;
  font-size: 0.9rem;
}

.poll__header {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.poll__icon {
  margin-top: 2px;
  flex-shrink: 0;
}

.poll__question {
  flex: 1;
  margin: 0;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}

.poll__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 2px 0 10px 26px;
  font-size: 0.75rem;
  opacity: 0.75;
}

.poll__status--closed {
  font-weight: 600;
}

.poll__choices,
.poll__results {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.poll__choice {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid rgba(var(--v-border-color), 0.35);
  border-radius: 10px;
  color: inherit;
  text-align: left;
  overflow-wrap: anywhere;
  transition: border-color 0.15s, background-color 0.15s;
}

.poll__choice.is-selected {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}

.poll__result {
  display: block;
  width: 100%;
  padding: 4px 0;
  color: inherit;
  text-align: left;
}

.poll__result.is-clickable {
  cursor: pointer;
}

.poll__result-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
  font-size: 0.9rem;
}

.poll__result-text {
  overflow-wrap: anywhere;
}

.poll__result.is-mine .poll__result-text {
  font-weight: 600;
}

.poll__percent {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
  font-size: 0.85rem;
}

.poll__footer {
  margin-top: 8px;
  font-size: 0.75rem;
  opacity: 0.75;
}
</style>
