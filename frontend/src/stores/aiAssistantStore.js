/**
 * @file Store del asistente de IA
 * @description Conversación privada con "Converxar IA" (tutor de idiomas y ayuda de la app) y el
 * uso del día (límite diario del servidor). Se comparte entre Inicio y Aprender.
 * API: GET/POST/DELETE /api/ai/messages
 */
import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import api from '@/services/api';
import { useAuthStore } from './authStore';

export const MAX_AI_MESSAGE_LENGTH = 1000; // igual que el servidor
// El idioma que el usuario eligió en la sala Aprender (LearnView)
const LEARNING_LANGUAGE_KEY = 'learn.language';

export const useAiAssistantStore = defineStore('aiAssistant', () => {
  const open = ref(false);
  const messages = ref([]);
  const usage = ref(null);
  const loading = ref(false);
  const loaded = ref(false);
  const sending = ref(false);
  const error = ref(''); // código del servidor: daily_limit, ai_unavailable, too_many, ...
  let ownerId = null;

  const remaining = computed(() => usage.value?.remaining ?? null);
  const limitReached = computed(() => usage.value !== null && usage.value.remaining <= 0);
  // ¿Ya empezó otro día? (el límite que tenemos guardado es viejo)
  const usageExpired = () => Boolean(usage.value?.resets_at) && Date.now() >= Date.parse(usage.value.resets_at);

  // Con el límite alcanzado, al empezar el día siguiente se vuelve a preguntar (la app puede quedar
  // abierta toda la noche: sin esto el chat seguía bloqueado hasta recargar la página)
  let resetTimer = null;
  watch(usage, (value) => {
    clearTimeout(resetTimer);
    resetTimer = null;
    if (!value || value.remaining > 0 || !value.resets_at) return;
    const wait = Math.min(Math.max(Date.parse(value.resets_at) - Date.now(), 0) + 1000, 24 * 60 * 60 * 1000);
    resetTimer = setTimeout(() => load({ force: true }), wait);
  });

  const errorCode = (e) => e?.response?.data?.error || (e?.code === 'ECONNABORTED' ? 'ai_unavailable' : 'generic');

  /** Si cambió el usuario (cerró sesión y entró otro), se olvida lo anterior */
  const ensureOwner = () => {
    const userId = useAuthStore().user?.id ?? null;
    if (userId === ownerId) return;
    ownerId = userId;
    messages.value = [];
    usage.value = null;
    loaded.value = false;
    error.value = '';
  };

  const load = async ({ force = false } = {}) => {
    ensureOwner();
    if ((loaded.value && !force) || loading.value) return;
    loading.value = true;
    try {
      const { data } = await api.get('/api/ai/messages', { silent: true });
      messages.value = data.messages;
      usage.value = data.usage;
      loaded.value = true;
      error.value = '';
    } catch (e) {
      error.value = errorCode(e);
    } finally {
      loading.value = false;
    }
  };

  const openPanel = () => {
    open.value = true;
    load({ force: usageExpired() });
  };

  const closePanel = () => {
    open.value = false;
  };

  /**
   * Manda un mensaje. Se muestra enseguida; si falla se quita y se devuelve false
   * (el texto queda en el campo para reintentar).
   */
  const send = async (content) => {
    const text = String(content || '').trim();
    ensureOwner();
    if (limitReached.value && usageExpired()) await load({ force: true });
    if (!text || sending.value || limitReached.value) return false;
    sending.value = true;
    error.value = '';
    const tempId = `tmp-${Date.now()}`;
    messages.value = [...messages.value, { id: tempId, role: 'user', content: text, pending: true }];
    try {
      const learning = localStorage.getItem(LEARNING_LANGUAGE_KEY) || undefined;
      const { data } = await api.post('/api/ai/messages', { content: text, learning }, {
        silent: true,
        // La respuesta del modelo puede tardar más que los 30 s por defecto
        timeout: 90 * 1000,
      });
      messages.value = [...messages.value.filter(message => message.id !== tempId), ...data.messages];
      usage.value = data.usage;
      return true;
    } catch (e) {
      messages.value = messages.value.filter(message => message.id !== tempId);
      error.value = errorCode(e);
      if (e?.response?.data?.usage) usage.value = e.response.data.usage;
      return false;
    } finally {
      sending.value = false;
    }
  };

  /** Empieza una conversación nueva (no reinicia el límite del día) */
  const clear = async () => {
    try {
      const { data } = await api.delete('/api/ai/messages', { silent: true });
      messages.value = [];
      if (data?.usage) usage.value = data.usage;
      error.value = '';
    } catch (e) {
      error.value = errorCode(e);
    }
  };

  return {
    open,
    messages,
    usage,
    loading,
    loaded,
    sending,
    error,
    remaining,
    limitReached,
    load,
    openPanel,
    closePanel,
    send,
    clear,
  };
});
