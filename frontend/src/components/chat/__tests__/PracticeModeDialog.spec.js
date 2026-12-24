import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import api from '@/services/api';
import PracticeModeDialog from '../PracticeModeDialog.vue';
import { useAuthStore } from '@/stores/authStore';
import { useTranslationStore } from '@/stores/translationStore';
import es from '@/i18n/locales/es';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.visualViewport ??= Object.assign(new EventTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });

// jsdom no reproduce audio: se registra qué tramo se pidió
const played = [];
window.HTMLMediaElement.prototype.play = function play() { played.push(this.currentTime); return Promise.resolve(); };
window.HTMLMediaElement.prototype.pause = () => {};

const i18n = createI18n({ legacy: false, locale: 'es', missingWarn: false, fallbackWarn: false, messages: { es } });

const SEGMENTS = [
  { start: 0.1, end: 0.7, text: 'Hola, ¿cómo estás?', translation: 'Hello, how are you?', pronunciation: 'OH-lah, KOH-moh ehs-TAHS' },
  { start: 1.1, end: 2.6, text: 'Mañana vamos a la playa.', translation: "Tomorrow we're going to the beach.", pronunciation: 'mah-NYAH-nah VAH-mohs' },
];

const mountDialog = () => mount(PracticeModeDialog, {
  props: { modelValue: true, message: { id: 7, audio_url: '/uploads/audio/n.webm' } },
  attachTo: document.body,
  global: { plugins: [createVuetify({ components, directives }), i18n] },
});

describe('PracticeModeDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    played.length = 0;
    document.body.innerHTML = '';
    useAuthStore().user = { id: 1, preferred_language_id: 2 };
    useTranslationStore().languages = [
      { id: 1, code: 'es', name: 'Spanish', native_name: 'Español', is_active: true },
      { id: 2, code: 'en', name: 'English', native_name: 'English', is_active: true },
    ];
    api.post.mockResolvedValue({ data: { practice: { segments: SEGMENTS } } });
  });

  it('pide la práctica en el idioma del usuario y muestra original, traducción y pronunciación', async () => {
    mountDialog();
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith('/api/messages/7/practice', { language: 'en' }, { timeout: 120000 });
    const text = document.body.textContent;
    expect(text).toContain('Mañana vamos a la playa.');
    expect(text).toContain("Tomorrow we're going to the beach.");
    expect(text).toContain('mah-NYAH-nah VAH-mohs');
    expect(document.querySelectorAll('.practice-segment')).toHaveLength(2);
  });

  it('cada frase se escucha desde su propio inicio', async () => {
    mountDialog();
    await flushPromises();
    document.querySelectorAll('.segment-play')[1].click();
    await flushPromises();
    expect(played.at(-1)).toBe(1.1);
  });

  it('si el servidor no tiene transcripción, lo explica', async () => {
    api.post.mockRejectedValue({ response: { data: { error: 'no_transcription' } } });
    mountDialog();
    await flushPromises();
    expect(document.body.textContent).toContain(es.practice.noTranscription);
  });
});
