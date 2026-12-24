import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import { createVuetify } from 'vuetify';
import * as components from 'vuetify/components';
import * as directives from 'vuetify/directives';
import api from '@/services/api';
import PollMessage from '../PollMessage.vue';
import CreatePollDialog from '../CreatePollDialog.vue';
import { usePollStore } from '@/stores/pollStore';
import { getMessagePreview } from '@/utils/conversationDisplay';
import es from '@/i18n/locales/es';

vi.mock('@/services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.visualViewport ??= Object.assign(new EventTarget(), { width: 1024, height: 768, scale: 1, offsetLeft: 0, offsetTop: 0 });

const i18n = createI18n({ legacy: false, locale: 'es', missingWarn: false, fallbackWarn: false, messages: { es } });
const snackbar = { error: vi.fn(), show: vi.fn() };
const plugins = () => ({ plugins: [createVuetify({ components, directives }), i18n], provide: { snackbar } });

const makePoll = (over = {}) => ({
  id: 7,
  conversation_id: 3,
  question: 'Where do we have dinner?',
  anonymous: true,
  closes_at: null,
  closed: false,
  total_votes: 0,
  my_option_id: null,
  can_close: false,
  can_delete: false,
  options: [
    { id: 11, text: 'Pizza', votes: 0, percent: 0 },
    { id: 12, text: 'Sushi', votes: 0, percent: 0 },
    { id: 13, text: 'Barbecue', votes: 0, percent: 0 },
  ],
  ...over,
});

const mountPoll = () => mount(PollMessage, { props: { conversationId: 3, pollId: 7 }, attachTo: document.body, global: plugins() });

describe('PollMessage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    document.body.innerHTML = '';
    api.get.mockResolvedValue({ data: { poll: makePoll() } });
  });

  it('muestra la pregunta traducida y las opciones para votar; al votar pasa a resultados', async () => {
    const wrapper = mountPoll();
    await flushPromises();
    expect(api.get).toHaveBeenCalledWith('/api/groups/3/polls/7', { silent: true });
    expect(wrapper.find('[data-test="poll-question"]').text()).toBe('Where do we have dinner?');
    expect(wrapper.findAll('[data-test="poll-choice"]')).toHaveLength(3);
    expect(wrapper.find('[data-test="poll-vote"]').attributes('disabled')).toBeDefined();

    api.post.mockResolvedValue({ data: { poll: makePoll({
      total_votes: 1, my_option_id: 12,
      options: [{ id: 11, text: 'Pizza', votes: 0, percent: 0 }, { id: 12, text: 'Sushi', votes: 1, percent: 100 }, { id: 13, text: 'Barbecue', votes: 0, percent: 0 }],
    }) } });
    await wrapper.findAll('[data-test="poll-choice"]')[1].trigger('click');
    await wrapper.find('[data-test="poll-vote"]').trigger('click');
    await flushPromises();

    expect(api.post).toHaveBeenCalledWith('/api/groups/3/polls/7/vote', { optionId: 12 }, { silent: true });
    expect(wrapper.findAll('[data-test="poll-choice"]')).toHaveLength(0);
    const results = wrapper.findAll('[data-test="poll-result"]');
    expect(results).toHaveLength(3);
    expect(results[1].text()).toContain('100%');
    expect(results[1].classes()).toContain('is-mine');
    expect(wrapper.find('[data-test="poll-total"]').text()).toBe('1 voto');
  });

  it('los votos de los demás llegan en vivo y actualizan los porcentajes', async () => {
    api.get.mockResolvedValue({ data: { poll: makePoll({ my_option_id: 11, total_votes: 1, options: makePoll().options.map(o => (o.id === 11 ? { ...o, votes: 1, percent: 100 } : o)) }) } });
    const wrapper = mountPoll();
    await flushPromises();
    usePollStore().applyUpdate({ pollId: 7, total_votes: 4, counts: { 11: 1, 12: 3 }, closed: false });
    await flushPromises();
    const results = wrapper.findAll('[data-test="poll-result"]');
    expect(results[0].text()).toContain('25%');
    expect(results[1].text()).toContain('75%');
    expect(wrapper.find('[data-test="poll-total"]').text()).toBe('4 votos');
  });

  it('anónima: tocar una opción no muestra votantes; pública: sí', async () => {
    const voted = { my_option_id: 11, total_votes: 1, options: makePoll().options.map(o => (o.id === 11 ? { ...o, votes: 1, percent: 100 } : o)) };
    api.get.mockResolvedValue({ data: { poll: makePoll(voted) } });
    let wrapper = mountPoll();
    await flushPromises();
    await wrapper.findAll('[data-test="poll-result"]')[0].trigger('click');
    expect(api.get).toHaveBeenCalledTimes(1);
    wrapper.unmount();

    setActivePinia(createPinia());
    api.get.mockReset();
    api.get.mockImplementation(async (url) => (url.endsWith('/voters')
      ? { data: { voters: [{ id: 5, username: 'bob', first_name: 'Bob', last_name: 'Smith' }] } }
      : { data: { poll: makePoll({ ...voted, anonymous: false }) } }));
    wrapper = mountPoll();
    await flushPromises();
    await wrapper.findAll('[data-test="poll-result"]')[0].trigger('click');
    await flushPromises();
    expect(api.get).toHaveBeenCalledWith('/api/groups/3/polls/7/voters', { params: { optionId: 11 }, silent: true });
    expect(document.querySelector('[data-test="poll-voters"]').textContent).toContain('Bob Smith');
  });

  it('cerrada: muestra resultados y el estado; si pasa la hora de cierre se cierra sola', async () => {
    api.get.mockResolvedValue({ data: { poll: makePoll({ closes_at: new Date(Date.now() - 1000).toISOString() }) } });
    const wrapper = mountPoll();
    await flushPromises();
    expect(wrapper.find('[data-test="poll-status"]').text()).toBe(es.poll.closed);
    expect(wrapper.findAll('[data-test="poll-choice"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-test="poll-result"]')).toHaveLength(3);
  });

  it('si el servidor rechaza el voto (ya votó) lo avisa y recarga el estado real', async () => {
    const wrapper = mountPoll();
    await flushPromises();
    api.post.mockRejectedValue({ response: { status: 409, data: { error: 'already_voted' } } });
    await wrapper.findAll('[data-test="poll-choice"]')[0].trigger('click');
    await wrapper.find('[data-test="poll-vote"]').trigger('click');
    await flushPromises();
    expect(snackbar.error).toHaveBeenCalledWith(es.poll.errors.alreadyVoted);
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('el autor o un admin la puede cerrar desde el menú', async () => {
    api.get.mockResolvedValue({ data: { poll: makePoll({ can_close: true }) } });
    api.post.mockResolvedValue({ data: { poll: makePoll({ closed: true }) } });
    const wrapper = mountPoll();
    await flushPromises();
    await wrapper.find('[data-test="poll-menu"]').trigger('click');
    await flushPromises();
    document.querySelector('[data-test="poll-close"]').click();
    await flushPromises();
    expect(api.post).toHaveBeenCalledWith('/api/groups/3/polls/7/close', {}, { silent: true });
    expect(wrapper.find('[data-test="poll-status"]').text()).toBe(es.poll.closed);
  });
});

describe('CreatePollDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  const mountDialog = () => mount(CreatePollDialog, { props: { modelValue: true, conversationId: 3 }, attachTo: document.body, global: plugins() });
  const setInput = async (el, value) => { el.value = value; el.dispatchEvent(new Event('input')); await flushPromises(); };
  const publishDisabled = () => document.querySelector('[data-test="poll-publish"]').disabled;

  it('valida, agrega opciones y publica con el cierre en UTC', async () => {
    const wrapper = mountDialog();
    await flushPromises();
    expect(publishDisabled()).toBe(true);

    await setInput(document.querySelector('[data-test="poll-question-input"] textarea'), '¿Dónde cenamos?');
    let inputs = document.querySelectorAll('[data-test="poll-option-input"] input');
    await setInput(inputs[0], 'Pizza');
    await setInput(inputs[1], 'pizza');
    expect(publishDisabled()).toBe(true); // repetidas
    await setInput(inputs[1], 'Sushi');
    expect(publishDisabled()).toBe(false);

    document.querySelector('[data-test="poll-add-option"]').click();
    await flushPromises();
    inputs = document.querySelectorAll('[data-test="poll-option-input"] input');
    expect(inputs).toHaveLength(3);
    await setInput(inputs[2], 'Asado');

    const future = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    const local = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`;
    await setInput(document.querySelector('[data-test="poll-closes-at"] input'), local);

    const message = { id: 90, conversation_id: 3, message_type: 'poll', content: '¿Dónde cenamos?', poll: { id: 7 } };
    api.post.mockResolvedValue({ data: { poll: makePoll(), message } });
    document.querySelector('[data-test="poll-publish"]').click();
    await flushPromises();

    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/api/groups/3/polls');
    expect(body).toEqual({
      question: '¿Dónde cenamos?',
      options: ['Pizza', 'Sushi', 'Asado'],
      anonymous: true,
      closes_at: new Date(local).toISOString(),
    });
    expect(wrapper.emitted('created')[0][0].message).toEqual(message);
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([false]);
  });

  it('no deja menos de 2 ni más de 10 opciones', async () => {
    mountDialog();
    await flushPromises();
    expect(document.querySelector('[data-test="poll-remove-option"]').disabled).toBe(true);
    for (let i = 0; i < 8; i++) {
      document.querySelector('[data-test="poll-add-option"]').click();
      await flushPromises();
    }
    expect(document.querySelectorAll('[data-test="poll-option-input"]')).toHaveLength(10);
    expect(document.querySelector('[data-test="poll-add-option"]')).toBeNull();
  });
});

describe('Vista previa de una encuesta', () => {
  it('en la lista de chats se ve con su ícono', () => {
    expect(getMessagePreview({ message_type: 'poll', content: '¿Dónde cenamos?' })).toBe('📊 ¿Dónde cenamos?');
  });
});
