import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref, shallowRef } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import api from '@/services/api';
import es from '@/i18n/locales/es';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() } }));
const route = { query: {} };
const replace = vi.fn();
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ replace, push: vi.fn() }) }));

const lk = {};
vi.mock('@/composables/useLiveKitRoom', () => ({
  Track: { Source: { ScreenShare: 'screen_share' } },
  useLiveKitRoom: () => lk,
}));
vi.mock('@/components/call/ParticipantTile.vue', () => ({ default: { template: '<div />' } }));
vi.mock('@/components/call/SubtitlesOverlay.vue', () => ({ default: { template: '<div />' } }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.visualViewport ??= Object.assign(new EventTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });
window.HTMLMediaElement.prototype.play = () => Promise.resolve();

const i18n = createI18n({ legacy: false, locale: 'es', missingWarn: false, fallbackWarn: false, messages: { es } });

const mountCall = async () => {
  const { default: CallView } = await import('../call/CallView.vue');
  return mount(CallView, {
    props: { conversationId: '5' },
    attachTo: document.body,
    global: { plugins: [createVuetify({ components, directives }), i18n] },
  });
};

describe('CallView abierta desde la notificación', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    document.body.innerHTML = '';
    Object.assign(lk, {
      room: shallowRef(null), state: ref('idle'), error: ref(null), mediaError: ref(null), participants: ref([]),
      activeSpeakers: ref(new Set()), revision: ref(0), micEnabled: ref(true), cameraEnabled: ref(true),
      screenSharing: ref(false), audioBlocked: ref(true), micPublishFailed: ref(false),
      connect: vi.fn(async () => {}), leave: vi.fn(async () => {}), toggleMicrophone: vi.fn(), toggleCamera: vi.fn(),
      toggleScreenShare: vi.fn(), startAudio: vi.fn(async () => { lk.audioBlocked.value = false; }), retryMicrophone: vi.fn(),
    });
    api.post.mockImplementation(async (url) => (url === '/api/rooms'
      ? { data: { roomName: 'conv-5' } }
      : url === '/api/livekit/token' ? { data: { url: 'wss://x', token: 't', subtitleLanguage: 'es' } } : { data: {} }));
  });

  it('no conecta hasta tocar Aceptar; al aceptar conecta y habilita el audio', async () => {
    route.query = { join: '1', from: 'push' };
    await mountCall();
    await flushPromises();
    expect(document.body.textContent).toContain(es.call.accept);
    expect(lk.connect).not.toHaveBeenCalled();

    document.querySelector(`[aria-label="${es.call.accept}"]`).click();
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith('/api/rooms', { conversationId: 5, notify: false });
    expect(lk.connect).toHaveBeenCalledWith('wss://x', 't');
    expect(lk.startAudio).toHaveBeenCalled();
  });

  it('un doble toque en Aceptar conecta una sola vez (sin participante fantasma)', async () => {
    route.query = { join: '1', from: 'push' };
    await mountCall();
    await flushPromises();
    const accept = document.querySelector(`[aria-label="${es.call.accept}"]`);
    accept.click();
    accept.click();
    await flushPromises();
    expect(api.post.mock.calls.filter(([url]) => url === '/api/rooms')).toHaveLength(1);
    expect(lk.connect).toHaveBeenCalledTimes(1);
  });

  it('con la persona bloqueada muestra el motivo, no "no sos integrante"', async () => {
    route.query = {};
    api.post.mockImplementation(async (url) => {
      if (url === '/api/rooms') throw Object.assign(new Error('403'), { response: { status: 403, data: { error: 'blocked_by_you' } } });
      return { data: {} };
    });
    await mountCall();
    await flushPromises();
    expect(document.body.textContent).toContain(es.moderation.errors.blocked_by_you);
    expect(lk.connect).not.toHaveBeenCalled();
  });

  it('rechazar desde la notificación avisa al servidor y vuelve al chat', async () => {
    route.query = { join: '1', from: 'push' };
    await mountCall();
    await flushPromises();
    document.querySelector(`[aria-label="${es.call.decline}"]`).click();
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith('/api/rooms/5/decline', {}, { silent: true });
    expect(lk.connect).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalled();
  });

  it('flujo normal (desde la app): conecta directo', async () => {
    route.query = { join: '1' };
    await mountCall();
    await flushPromises();
    expect(lk.connect).toHaveBeenCalled();
  });

  it('si el micrófono no se publicó, avisa con opción de reintentar', async () => {
    route.query = {};
    lk.micPublishFailed.value = true;
    await mountCall();
    await flushPromises();
    expect(document.body.textContent).toContain(es.call.micFailed);
  });
});

describe('CallView: pantalla compartida y vista destacada', () => {
  const participant = (identity, sharing = false) => ({
    identity,
    name: identity,
    getTrackPublication: (source) => (sharing && source === 'screen_share' ? {} : null),
  });
  const focused = () => document.querySelector('.call-stage__main [data-tile]')?.getAttribute('data-tile');
  const thumbs = () => [...document.querySelectorAll('.call-stage__strip [data-tile]')].map(el => el.getAttribute('data-tile'));

  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    document.body.innerHTML = '';
    route.query = { join: '1' };
    Object.assign(lk, {
      room: shallowRef({ localParticipant: { identity: 'yo' } }), state: ref('connected'), error: ref(null), mediaError: ref(null),
      participants: ref([participant('yo'), participant('ana', true)]),
      activeSpeakers: ref(new Set()), revision: ref(0), micEnabled: ref(true), cameraEnabled: ref(true),
      screenSharing: ref(false), audioBlocked: ref(false), micPublishFailed: ref(false),
      connect: vi.fn(async () => {}), leave: vi.fn(async () => {}), toggleMicrophone: vi.fn(), toggleCamera: vi.fn(),
      toggleScreenShare: vi.fn(), startAudio: vi.fn(async () => {}), retryMicrophone: vi.fn(),
    });
    api.post.mockImplementation(async (url) => (url === '/api/rooms'
      ? { data: { roomName: 'conv-5' } }
      : url === '/api/livekit/token' ? { data: { url: 'wss://x', token: 't', subtitleLanguage: 'es' } } : { data: {} }));
  });

  it('con una pantalla compartida la muestra destacada y las cámaras en miniatura', async () => {
    await mountCall();
    await flushPromises();
    expect(document.querySelector('[data-test="call-stage"]')).not.toBeNull();
    expect(focused()).toBe('ana-screen');
    expect(thumbs()).toEqual(['yo-camera', 'ana-camera']);
  });

  it('tocar una miniatura la destaca', async () => {
    await mountCall();
    await flushPromises();
    document.querySelector('.call-stage__strip [data-tile="ana-camera"]').click();
    await flushPromises();
    expect(focused()).toBe('ana-camera');
    expect(thumbs()).toContain('ana-screen');
  });

  it('el botón alterna entre cuadrícula y destacado', async () => {
    await mountCall();
    await flushPromises();
    document.querySelector('[data-test="call-layout"]').click();
    await flushPromises();
    expect(document.querySelector('[data-test="call-grid"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-test="call-grid"] [data-tile]')).toHaveLength(3);

    document.querySelector('[data-test="call-layout"]').click();
    await flushPromises();
    expect(focused()).toBe('ana-screen');
  });

  it('sin pantalla compartida es cuadrícula; tocar a alguien lo destaca; y si empiezan a compartir, se destaca la pantalla', async () => {
    lk.participants.value = [participant('yo'), participant('ana')];
    await mountCall();
    await flushPromises();
    expect(document.querySelector('[data-test="call-grid"]')).not.toBeNull();

    document.querySelector('[data-test="call-grid"] [data-tile="ana-camera"]').click();
    await flushPromises();
    expect(focused()).toBe('ana-camera');

    lk.participants.value = [participant('yo'), participant('ana', true)];
    await flushPromises();
    expect(focused()).toBe('ana-screen');
  });
});
