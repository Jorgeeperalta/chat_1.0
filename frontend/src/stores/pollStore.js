/**
 * @file Store de encuestas de grupo
 * @description Cada encuesta (por id) tal como la ve el usuario: en su idioma, con los totales y su
 * propio voto. Los votos de los demás llegan en vivo por Socket.io ('poll_updated') y actualizan
 * los porcentajes sin volver a pedir la encuesta.
 * API: /api/groups/:groupId/polls (ver backend/src/routes/pollRoutes.js)
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';
import api from '@/services/api';

export const POLL_LIMITS = {
  question: 300, // igual que el servidor
  option: 100,
  minOptions: 2,
  maxOptions: 10,
};

const base = (conversationId) => `/api/groups/${conversationId}/polls`;

export const usePollStore = defineStore('polls', () => {
  const polls = ref({});
  const loading = ref({});
  const errors = ref({});

  const store = (poll) => {
    polls.value[poll.id] = poll;
    return poll;
  };

  /** Detalle (si ya está y no se fuerza, no se vuelve a pedir) */
  const fetchPoll = async (conversationId, pollId, { force = false } = {}) => {
    if (!force && polls.value[pollId]) return polls.value[pollId];
    if (loading.value[pollId]) return null;
    loading.value[pollId] = true;
    errors.value[pollId] = null;
    try {
      const { data } = await api.get(`${base(conversationId)}/${pollId}`, { silent: true });
      return store(data.poll);
    } catch (error) {
      errors.value[pollId] = error?.response?.data?.error || 'generic';
      return null;
    } finally {
      loading.value[pollId] = false;
    }
  };

  /** @returns {Promise<{poll: Object, message: Object}>} */
  const createPoll = async (conversationId, payload) => {
    const { data } = await api.post(base(conversationId), payload, { silent: true });
    store(data.poll);
    return data;
  };

  const vote = async (conversationId, pollId, optionId) => {
    const { data } = await api.post(`${base(conversationId)}/${pollId}/vote`, { optionId }, { silent: true });
    return store(data.poll);
  };

  const closePoll = async (conversationId, pollId) => {
    const { data } = await api.post(`${base(conversationId)}/${pollId}/close`, {}, { silent: true });
    return store(data.poll);
  };

  const deletePoll = async (conversationId, pollId) => {
    await api.delete(`${base(conversationId)}/${pollId}`, { silent: true });
    delete polls.value[pollId];
  };

  const fetchVoters = async (conversationId, pollId, optionId) => {
    const { data } = await api.get(`${base(conversationId)}/${pollId}/voters`, { params: { optionId }, silent: true });
    return data.voters;
  };

  /**
   * Aviso en vivo: nuevos totales (sin votantes) y si se cerró
   * @param {{pollId: number, total_votes: number, counts: Object, closed: boolean, closed_at: string|null}} update
   */
  const applyUpdate = (update) => {
    const poll = polls.value[update?.pollId];
    if (!poll) return;
    const total = Number(update.total_votes) || 0;
    const counts = update.counts || {};
    poll.options = poll.options.map((option) => {
      const votes = Number(counts[option.id]) || 0;
      return { ...option, votes, percent: total ? Math.round((votes / total) * 100) : 0 };
    });
    poll.total_votes = total;
    if (update.closed) {
      poll.closed = true;
      poll.closed_at = update.closed_at || poll.closed_at;
      poll.can_close = false;
    }
    if (total > 0) poll.can_delete = false;
  };

  /** Pasó la hora de cierre (el cierre automático no tiene aviso en vivo) */
  const markExpired = (pollId) => {
    const poll = polls.value[pollId];
    if (!poll || poll.closed) return;
    poll.closed = true;
    poll.can_close = false;
  };

  return {
    polls,
    loading,
    errors,
    fetchPoll,
    createPoll,
    vote,
    closePoll,
    deletePoll,
    fetchVoters,
    applyUpdate,
    markExpired,
  };
});
