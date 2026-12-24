import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import api from '@/services/api';
import ReportDialog from '../ReportDialog.vue';
import MessageBubble from '../MessageBubble.vue';
import { useBlockStore } from '@/stores/blockStore';
import { useAuthStore } from '@/stores/authStore';
import es from '@/i18n/locales/es';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.visualViewport ??= Object.assign(new EventTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });

const i18n = createI18n({ legacy: false, locale: 'es', missingWarn: false, fallbackWarn: false, messages: { es } });
const snackbar = { error: vi.fn(), success: vi.fn(), show: vi.fn() };
const plugins = () => ({ plugins: [createVuetify({ components, directives }), i18n], provide: { snackbar } });

const BOB = { id: 9, username: 'bob', first_name: 'Bob', last_name: '' };

describe('ReportDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    document.body.innerHTML = '';
    useAuthStore().user = { id: 1 };
    api.post.mockResolvedValue({ data: { report: { id: 1, status: 'pending' } } });
  });

  const mountDialog = (target) => mount(ReportDialog, { props: { modelValue: true, target }, attachTo: document.body, global: plugins() });
  const pickReason = async (index) => {
    document.querySelectorAll('[data-test="report-reasons"] input[type="radio"]')[index].click();
    await flushPromises();
  };

  it('sin motivo no se puede enviar; denuncia un mensaje con motivo y comentario', async () => {
    const wrapper = mountDialog({ type: 'message', messageId: 340, userId: BOB.id, name: 'Bob', user: BOB });
    await flushPromises();
    expect(document.querySelector('[data-test="report-send"]').disabled).toBe(true);
    expect(document.body.textContent).toContain(es.moderation.privacyHint);

    await pickReason(1); // harassment
    const comment = document.querySelector('[data-test="report-comment"] textarea');
    comment.value = 'me insultó';
    comment.dispatchEvent(new Event('input'));
    await flushPromises();
    document.querySelector('[data-test="report-send"]').click();
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith('/api/reports', { type: 'message', message_id: 340, reason: 'harassment', comment: 'me insultó' }, { silent: true });
    expect(snackbar.success).toHaveBeenCalledWith(es.moderation.sent);
    expect(wrapper.emitted('update:modelValue').at(-1)).toEqual([false]);
  });

  it('denunciar a un usuario y bloquearlo también', async () => {
    mountDialog({ type: 'user', userId: BOB.id, name: 'Bob', user: BOB });
    await flushPromises();
    await pickReason(5); // impersonation
    document.querySelector('[data-test="report-also-block"] input').click();
    await flushPromises();
    document.querySelector('[data-test="report-send"]').click();
    await flushPromises();

    expect(api.post).toHaveBeenNthCalledWith(1, '/api/reports', { type: 'user', user_id: 9, reason: 'impersonation', comment: null }, { silent: true });
    expect(api.post).toHaveBeenNthCalledWith(2, '/api/blocks', { user_id: 9 }, { silent: true });
    expect(useBlockStore().isBlocked(9)).toBe(true);
  });

  it('si ya lo había denunciado, lo explica', async () => {
    api.post.mockRejectedValue({ response: { status: 409, data: { error: 'already_reported' } } });
    mountDialog({ type: 'message', messageId: 340, userId: BOB.id, name: 'Bob' });
    await flushPromises();
    await pickReason(0);
    document.querySelector('[data-test="report-send"]').click();
    await flushPromises();
    expect(snackbar.error).toHaveBeenCalledWith(es.moderation.errors.already_reported);
  });
});

describe('blockStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    useAuthStore().user = { id: 1 };
    api.post.mockResolvedValue({ data: { success: true } });
    api.delete.mockResolvedValue({ data: { success: true } });
  });

  it('carga, bloquea y desbloquea', async () => {
    api.get.mockResolvedValue({ data: { users: [{ id: 4, username: 'ana' }] } });
    const store = useBlockStore();
    await store.load();
    expect(store.isBlocked(4)).toBe(true);
    await store.block(BOB);
    expect(store.isBlocked('9')).toBe(true);
    await store.unblock(4);
    expect(api.delete).toHaveBeenCalledWith('/api/blocks/4', { silent: true });
    expect(store.isBlocked(4)).toBe(false);
  });

  it('si entra otro usuario no ve la lista anterior', async () => {
    api.get.mockResolvedValue({ data: { users: [{ id: 4 }] } });
    const store = useBlockStore();
    await store.load();
    useAuthStore().user = { id: 2 };
    api.get.mockResolvedValue({ data: { users: [] } });
    await store.load();
    expect(store.isBlocked(4)).toBe(false);
  });
});

describe('MessageBubble: denunciar', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useAuthStore().user = { id: 1 };
    document.body.innerHTML = '';
  });

  const mountBubble = (message) => mount(MessageBubble, {
    props: { message: { type: 'text', message_type: 'text', created_at: new Date().toISOString(), ...message } },
    attachTo: document.body,
    global: plugins(),
  });

  it('en un mensaje ajeno ofrece "Denunciar" y avisa con el mensaje', async () => {
    const wrapper = mountBubble({ id: 10, sender_id: 9, sender: BOB, content: 'hola' });
    await wrapper.find('.message-content').trigger('click');
    await flushPromises();
    document.querySelector('[data-test="message-report"]').click();
    expect(wrapper.emitted('report')[0][0].id).toBe(10);
    wrapper.unmount();
  });

  it('en un mensaje propio no aparece', async () => {
    const wrapper = mountBubble({ id: 11, sender_id: 1, content: 'mío' });
    await wrapper.find('.message-content').trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-test="message-report"]')).toBeNull();
    wrapper.unmount();
  });
});
