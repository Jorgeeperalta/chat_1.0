import { describe, it, expect, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import SubtitlesOverlay from '../SubtitlesOverlay.vue';

const encoder = new TextEncoder();

// Room mínima de livekit-client: text streams (finales) y DataReceived (interims)
const makeRoom = () => ({
  localParticipant: { identity: 'user-1' },
  remoteParticipants: new Map([
    ['agent', { identity: 'agent', isAgent: true }],
    ['user-6', { identity: 'user-6', isAgent: false }],
  ]),
  textHandler: null,
  dataHandler: null,
  registerTextStreamHandler(topic, handler) { this.textHandler = handler; },
  unregisterTextStreamHandler() { this.textHandler = null; },
  on(event, handler) { this.dataHandler = handler; },
  off() { this.dataHandler = null; },
});

// from: quién publica (por defecto el agente de subtítulos)
const interim = (room, { segment = 'SG_1', speaker = 'user-6', name = 'Ana', text, topic = 'converxar.interim', from = 'agent' }) => {
  room.dataHandler(encoder.encode(JSON.stringify({
    type: 'interim', segment_id: segment, speaker_identity: speaker, speaker_name: name, original_language: 'es', text,
  })), room.remoteParticipants.get(from), undefined, topic);
};

const final = async (room, { segment = 'SG_1', speaker = 'user-6', name = 'Ana', language = 'en', text, from = 'agent' }) => {
  await room.textHandler({
    info: { attributes: { 'lk.segment_id': segment, speaker_identity: speaker, speaker_name: name, language } },
    readAll: async () => text,
  }, { identity: from });
};

const lines = (wrapper) => wrapper.findAll('.subtitles__line').map(line => ({
  interim: line.attributes('data-interim') === 'true',
  text: line.text(),
}));

describe('SubtitlesOverlay: subtítulos en vivo', () => {
  let room;
  const mountOverlay = (props = {}) => mount(SubtitlesOverlay, { props: { room, language: 'en', enabled: true, ...props } });

  beforeEach(() => {
    room = makeRoom();
  });

  it('mientras hablan muestra el original atenuado y lo actualiza en la misma fila', async () => {
    const wrapper = mountOverlay();
    interim(room, { text: 'Mañana' });
    await flushPromises();
    interim(room, { text: 'Mañana vamos a la playa' });
    await flushPromises();
    expect(lines(wrapper)).toEqual([{ interim: true, text: 'Ana: Mañana vamos a la playa' }]);
    expect(wrapper.find('.subtitles__line').classes()).toContain('is-interim');
  });

  it('la traducción final reemplaza al interim de esa frase', async () => {
    const wrapper = mountOverlay();
    interim(room, { text: 'Mañana vamos a la playa' });
    await flushPromises();
    await final(room, { text: "Tomorrow we're going to the beach." });
    await flushPromises();
    expect(lines(wrapper)).toEqual([{ interim: false, text: "Ana: Tomorrow we're going to the beach." }]);
  });

  it('un interim atrasado de una frase ya cerrada no vuelve a aparecer', async () => {
    const wrapper = mountOverlay();
    await final(room, { text: 'Hello' });
    interim(room, { text: 'Hol' });
    await flushPromises();
    expect(lines(wrapper)).toEqual([{ interim: false, text: 'Ana: Hello' }]);
  });

  it('frases distintas son filas distintas (como máximo 3)', async () => {
    const wrapper = mountOverlay();
    await final(room, { segment: 'SG_1', text: 'One' });
    interim(room, { segment: 'SG_2', text: 'Dos' });
    interim(room, { segment: 'SG_3', speaker: 'user-7', name: 'Beto', text: 'Tres' });
    interim(room, { segment: 'SG_4', text: 'Cuatro' });
    await flushPromises();
    expect(lines(wrapper).map(line => line.text)).toEqual(['Ana: Dos', 'Beto: Tres', 'Ana: Cuatro']);
  });

  it('ignora lo propio, otros tópicos y finales en otro idioma', async () => {
    const wrapper = mountOverlay();
    interim(room, { speaker: 'user-1', text: 'lo que digo yo' });
    interim(room, { segment: 'SG_9', text: 'otro tópico', topic: 'otra.cosa' });
    await final(room, { segment: 'SG_8', language: 'fr', text: 'Bonjour' });
    await flushPromises();
    expect(lines(wrapper)).toEqual([]);
  });

  it('descarta subtítulos que no publica el agente (falsos a nombre de otro)', async () => {
    const wrapper = mountOverlay();
    interim(room, { from: 'user-6', speaker: 'user-7', name: 'Beto', text: 'algo que Beto no dijo' });
    await final(room, { from: 'user-6', segment: 'SG_5', speaker: 'user-7', name: 'Beto', text: 'Fake' });
    await final(room, { from: 'desconocido', segment: 'SG_6', text: 'Fake 2' });
    await flushPromises();
    expect(lines(wrapper)).toEqual([]);
  });

  it('con "mostrar mientras hablan" apagado solo se ven los finales; al apagarlo se van los interims', async () => {
    const wrapper = mountOverlay();
    interim(room, { text: 'Mañana' });
    await flushPromises();
    expect(lines(wrapper)).toHaveLength(1);

    await wrapper.setProps({ showInterim: false });
    expect(lines(wrapper)).toEqual([]);
    interim(room, { segment: 'SG_2', text: 'Otra' });
    await final(room, { segment: 'SG_2', text: 'Another' });
    await flushPromises();
    expect(lines(wrapper)).toEqual([{ interim: false, text: 'Ana: Another' }]);
  });
});
