import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import api from '@/services/api';
import AiAssistant from '../AiAssistant.vue';
import { useAiAssistantStore } from '@/stores/aiAssistantStore';
import { useAuthStore } from '@/stores/authStore';
import es from '@/i18n/locales/es';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.visualViewport ??= Object.assign(new EventTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });

const i18n = createI18n({ legacy: false, locale: 'es', missingWarn: false, fallbackWarn: false, messages: { es } });

const usage = (used, limit = 30) => ({ limit, used, remaining: limit - used, resets_at: '2026-12-23T03:00:00.000Z' });
const reply = (id, content) => ({ data: {
  messages: [
    { id, role: 'user', content: 'Corregí: I go yesterday', created_at: '2026-12-22T15:00:00Z' },
    { id: id + 1, role: 'assistant', content, created_at: '2026-12-22T15:00:02Z' },
  ],
  usage: usage(1),
} });

const mountAssistant = () => mount(AiAssistant, {
  attachTo: document.body,
  global: { plugins: [createVuetify({ components, directives }), i18n] },
});

const panel = () => document.querySelector('[data-test="ai-panel"]');
const openPanel = async (wrapper) => {
  await wrapper.find('[data-test="ai-fab"]').trigger('click');
  await flushPromises();
};
const typeAndSend = async (text) => {
  const input = document.querySelector('[data-test="ai-input"] textarea');
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await flushPromises();
  document.querySelector('[data-test="ai-send"]').click();
  await flushPromises();
};

describe('AiAssistant', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    localStorage.clear();
    document.body.innerHTML = '';
    useAuthStore().user = { id: 1 };
    api.get.mockResolvedValue({ data: { messages: [], usage: usage(0) } });
    api.post.mockResolvedValue(reply(10, 'Se dice: **I went yesterday**.\n\n- *go* → *went*'));
    api.delete.mockResolvedValue({ data: { success: true, usage: usage(1) } });
  });

  it('el botón abre el chat, carga el historial y muestra bienvenida y sugerencias', async () => {
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    expect(api.get).toHaveBeenCalledWith('/api/ai/messages', { silent: true });
    expect(panel().textContent).toContain(es.ai.welcomeTitle);
    expect(document.querySelectorAll('[data-test="ai-suggestion"]')).toHaveLength(4);
    expect(panel().textContent).toContain('Te quedan 30 de 30 mensajes hoy');
  });

  it('manda la pregunta con el idioma de Aprender y muestra la respuesta con formato', async () => {
    localStorage.setItem('learn.language', 'en');
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    await typeAndSend('Corregí: I go yesterday');

    expect(api.post).toHaveBeenCalledWith(
      '/api/ai/messages',
      { content: 'Corregí: I go yesterday', learning: 'en' },
      expect.objectContaining({ silent: true }),
    );
    const messages = document.querySelectorAll('[data-test="ai-message"]');
    expect(messages).toHaveLength(2);
    expect(messages[1].querySelector('strong').textContent).toBe('I went yesterday');
    expect(messages[1].querySelectorAll('li')).toHaveLength(1);
    expect(panel().textContent).toContain('Te quedan 29 de 30 mensajes hoy');
  });

  it('una sugerencia se manda directo', async () => {
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    document.querySelectorAll('[data-test="ai-suggestion"]')[0].click();
    await flushPromises();
    expect(api.post.mock.calls[0][1].content).toBe(es.ai.suggestions[0]);
  });

  it('si falla, lo explica, quita el mensaje y devuelve el texto al campo', async () => {
    api.post.mockRejectedValue({ response: { status: 502, data: { error: 'ai_unavailable' } } });
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    await typeAndSend('hola');
    expect(document.querySelector('[data-test="ai-error"]').textContent).toContain(es.ai.errors.unavailable);
    expect(document.querySelectorAll('[data-test="ai-message"]')).toHaveLength(0);
    expect(document.querySelector('[data-test="ai-input"] textarea').value).toBe('hola');
  });

  it('al llegar al límite diario cambia el campo por el aviso', async () => {
    api.get.mockResolvedValue({ data: { messages: [], usage: usage(30) } });
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    expect(document.querySelector('[data-test="ai-limit"]')).not.toBeNull();
    expect(document.querySelector('[data-test="ai-input"]')).toBeNull();
  });

  it('nueva conversación vacía el historial', async () => {
    api.get.mockResolvedValue({ data: { messages: reply(1, 'hola').data.messages, usage: usage(1) } });
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    expect(document.querySelectorAll('[data-test="ai-message"]')).toHaveLength(2);
    document.querySelector('[data-test="ai-clear"]').click();
    await flushPromises();
    expect(api.delete).toHaveBeenCalledWith('/api/ai/messages', { silent: true });
    expect(document.querySelectorAll('[data-test="ai-message"]')).toHaveLength(0);
  });

  it('si entra otro usuario no ve la conversación anterior', async () => {
    const store = useAiAssistantStore();
    api.get.mockResolvedValue({ data: { messages: reply(1, 'de ana').data.messages, usage: usage(1) } });
    await store.load();
    expect(store.messages).toHaveLength(2);

    useAuthStore().user = { id: 2 };
    api.get.mockResolvedValue({ data: { messages: [], usage: usage(0) } });
    await store.load();
    expect(store.messages).toHaveLength(0);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('una sublista con viñetas dentro de pasos numerados no corre la numeración', async () => {
    api.post.mockResolvedValue(reply(20, '1. Abrí el chat\n   - tocá el clip\n2. Elegí el archivo'));
    const wrapper = mountAssistant();
    await openPanel(wrapper);
    await typeAndSend('¿cómo mando un archivo?');
    const markers = [...document.querySelectorAll('[data-test="ai-message"] .ai-marker')].map(m => m.textContent);
    expect(markers).toEqual(['1.', '◦', '2.']);
  });

  it('con el límite alcanzado, al día siguiente vuelve a preguntar al abrir', async () => {
    const store = useAiAssistantStore();
    api.get.mockResolvedValue({ data: { messages: [], usage: { ...usage(30), resets_at: '2000-01-01T03:00:00.000Z' } } });
    await store.load();
    expect(store.limitReached).toBe(true);

    api.get.mockResolvedValue({ data: { messages: [], usage: usage(0) } });
    store.openPanel();
    await flushPromises();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(store.limitReached).toBe(false);
  });

  it('con el límite alcanzado programa la consulta para cuando se renueva', async () => {
    vi.useFakeTimers();
    try {
      const store = useAiAssistantStore();
      const resets = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      api.get.mockResolvedValue({ data: { messages: [], usage: { ...usage(30), resets_at: resets } } });
      await store.load();
      expect(store.limitReached).toBe(true);
      api.get.mockResolvedValue({ data: { messages: [], usage: usage(0) } });
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000 + 2000);
      expect(api.get).toHaveBeenCalledTimes(2);
      expect(store.limitReached).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
