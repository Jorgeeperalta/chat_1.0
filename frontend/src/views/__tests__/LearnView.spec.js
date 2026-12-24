import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import api from '@/services/api';
import LearnView from '../LearnView.vue';
import { useAuthStore } from '@/stores/authStore';
import { useTranslationStore } from '@/stores/translationStore';
import es from '@/i18n/locales/es';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.visualViewport ??= Object.assign(new EventTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });

// jsdom no reproduce audio: se registra qué archivo y desde dónde
const played = [];
window.HTMLMediaElement.prototype.play = function play() {
  played.push({ src: this.getAttribute('src') || this.src, at: this.currentTime });
  return Promise.resolve();
};
window.HTMLMediaElement.prototype.pause = () => {};

const i18n = createI18n({ legacy: false, locale: 'es', missingWarn: false, fallbackWarn: false, messages: { es } });

const ITEM = {
  id: 9,
  source_type: 'audio',
  source_text: 'Quisiera un café con leche, por favor.',
  audio_url: '/uploads/audio/aprender.webm',
  language: 'en',
  created_at: '2026-12-21T20:00:00Z',
  segments: [{
    start: 0.4,
    end: 2.2,
    text: 'Quisiera un café con leche, por favor.',
    translation: 'I would like a coffee with milk, please.',
    pronunciation: 'ai wud LAIK a KO-fi wiz MILK, PLIS',
    audio_url: '/uploads/audio/tts/aprender_1_0.mp3',
  }],
};

const mountView = () => mount(LearnView, {
  attachTo: document.body,
  global: { plugins: [createVuetify({ components, directives }), i18n] },
});

describe('LearnView', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    localStorage.clear();
    played.length = 0;
    document.body.innerHTML = '';
    useAuthStore().user = { id: 1, native_language_id: 1 };
    useTranslationStore().languages = [
      { id: 1, code: 'es', name: 'Spanish', native_name: 'Español', is_active: true },
      { id: 2, code: 'en', name: 'English', native_name: 'English', is_active: true },
    ];
    api.get.mockResolvedValue({ data: { items: [] } });
    api.post.mockResolvedValue({ data: { item: ITEM } });
    api.delete.mockResolvedValue({ data: { success: true } });
  });

  it('carga el historial y propone un idioma distinto del propio', async () => {
    mountView();
    await flushPromises();
    expect(api.get).toHaveBeenCalledWith('/api/learn', { params: {}, silent: true });
    expect(localStorage.getItem('learn.language')).toBe('en');
    expect(document.body.textContent).toContain(es.learn.emptyHistory);
  });

  it('traduce un texto y muestra traducción, pronunciación y lo que dije', async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('textarea').setValue('Quisiera un café con leche, por favor.');
    await wrapper.find('[data-test="send-text"]').trigger('click');
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith('/api/learn', { language: 'en', text: 'Quisiera un café con leche, por favor.' }, expect.objectContaining({ silent: true }));
    expect(api.post.mock.calls[0][2].headers).toBeUndefined();
    const result = wrapper.find('[data-test="result"]').text();
    expect(result).toContain('I would like a coffee with milk, please.');
    expect(result).toContain('ai wud LAIK a KO-fi wiz MILK, PLIS');
    expect(result).toContain(es.learn.youSaid);
    expect(wrapper.findAll('[data-test="history-item"]')).toHaveLength(1);
  });

  it('▶ reproduce la voz de la traducción y "Tu voz" mi grabación desde el inicio de la frase', async () => {
    api.get.mockResolvedValue({ data: { items: [ITEM] } });
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-test="history-item"]').trigger('click');
    await flushPromises();

    await wrapper.find('.segment-play').trigger('click');
    await flushPromises();
    expect(played.at(-1).src).toContain('/uploads/audio/tts/aprender_1_0.mp3');

    await wrapper.find('.segment-own-voice').trigger('click');
    await flushPromises();
    expect(played.at(-1).src).toContain('/uploads/audio/aprender.webm');
    expect(played.at(-1).at).toBe(0.4);
  });

  it('explica cuando no se entendió lo grabado', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'no_speech' } } });
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('textarea').setValue('hola');
    await wrapper.find('[data-test="send-text"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="error"]').text()).toContain(es.learn.errors.noSpeech);
  });

  it('borra una práctica del historial', async () => {
    api.get.mockResolvedValue({ data: { items: [ITEM] } });
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-test="delete"]').trigger('click');
    await flushPromises();
    expect(api.delete).toHaveBeenCalledWith('/api/learn/9', { silent: true });
    expect(wrapper.findAll('[data-test="history-item"]')).toHaveLength(0);
  });

  it('sin micrófono disponible avisa en vez de romperse', async () => {
    const wrapper = mountView();
    await flushPromises();
    await wrapper.find('[data-test="record"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="error"]').text()).toContain(es.learn.errors.micUnsupported);
  });

  it('graba y manda el audio como multipart (no como JSON, que lo deja vacío)', async () => {
    const stopTrack = vi.fn();
    navigator.mediaDevices = { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] }) };
    window.MediaRecorder = class {
      static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
      constructor(stream, options) { this.mimeType = options.mimeType; this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        this.ondataavailable({ data: new Blob(['voz'], { type: this.mimeType }) });
        this.onstop();
      }
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const wrapper = mountView();
      await flushPromises();
      await wrapper.find('[data-test="record"]').trigger('click');
      await flushPromises();
      expect(document.body.textContent).toContain(es.learn.recording);
      vi.setSystemTime(Date.now() + 3000);
      await wrapper.find('[data-test="record"]').trigger('click');
      await flushPromises();

      const [url, body, config] = api.post.mock.calls[0];
      expect(url).toBe('/api/learn');
      expect(body).toBeInstanceOf(FormData);
      expect(body.get('language')).toBe('en');
      expect(body.get('audio').name).toBe('aprender.webm');
      expect(config.headers['Content-Type']).toBe('multipart/form-data');
      expect(stopTrack).toHaveBeenCalled();
      expect(wrapper.find('[data-test="result"]').text()).toContain('I would like a coffee with milk, please.');
    } finally {
      vi.useRealTimers();
      delete window.MediaRecorder;
      delete navigator.mediaDevices;
    }
  });
});
