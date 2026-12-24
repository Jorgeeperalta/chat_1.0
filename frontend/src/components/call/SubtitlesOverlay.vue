<!--
 * @file SubtitlesOverlay.vue
 * @description Subtítulos en vivo. Cada frase es una fila con el nombre de quien habla:
 *  1. Mientras habla: lo que va diciendo, en su idioma original y atenuado (interims de Deepgram,
 *     mensajes "converxar.interim"; no se traducen, no cuestan llamadas al LLM).
 *  2. Al terminar la frase: el agente manda el texto final (text stream "lk.transcription") en el
 *     idioma elegido, traducido si hacía falta, y reemplaza esa misma fila (mismo segment_id).
 * Lo que dice uno mismo no se muestra. showInterim = false muestra solo los finales.
 -->

<template>
  <div v-if="enabled && lines.length" class="subtitles" aria-live="polite">
    <TransitionGroup name="subtitle">
      <p
        v-for="line in lines"
        :key="line.id"
        class="subtitles__line"
        :class="{ 'is-interim': line.interim }"
        :data-interim="line.interim ? 'true' : 'false'"
      >
        <span class="subtitles__speaker" :style="{ color: line.color }">{{ line.speaker }}:</span>
        {{ line.text }}
      </p>
    </TransitionGroup>
  </div>
</template>

<script setup>
import { ref, watch, onBeforeUnmount } from 'vue';
import { RoomEvent } from 'livekit-client';
import { getAvatarColor } from '@/utils/conversationDisplay';

const CAPTIONS_TOPIC = 'lk.transcription';
const INTERIM_TOPIC = 'converxar.interim';

const props = defineProps({
  // Room de livekit-client (o null mientras conecta)
  room: { type: Object, default: null },
  language: { type: String, required: true },
  enabled: { type: Boolean, default: true },
  // Mostrar lo que van diciendo (en el idioma original) mientras hablan
  showInterim: { type: Boolean, default: true },
});

const MAX_LINES = 3;
// Un subtítulo viejo se va solo aunque nadie siga hablando
const LINE_TTL_MS = 9000;
// Frases ya cerradas: un interim atrasado de esas frases no vuelve a aparecer
const MAX_FINALIZED = 50;

const lines = ref([]);
const timers = new Map();
const finalized = new Set();
let registeredRoom = null;

const removeLine = (id) => {
  clearTimeout(timers.get(id));
  timers.delete(id);
  lines.value = lines.value.filter(item => item.id !== id);
};

/** Agrega la fila o reemplaza la de la misma frase (en su lugar, sin saltar al final) */
const upsertLine = (line) => {
  const index = lines.value.findIndex(item => item.id === line.id);
  if (index === -1) {
    const next = [...lines.value, line];
    for (const dropped of next.slice(0, Math.max(0, next.length - MAX_LINES))) {
      clearTimeout(timers.get(dropped.id));
      timers.delete(dropped.id);
    }
    lines.value = next.slice(-MAX_LINES);
  } else {
    const next = [...lines.value];
    next[index] = line;
    lines.value = next;
  }
  clearTimeout(timers.get(line.id));
  timers.set(line.id, setTimeout(() => removeLine(line.id), LINE_TTL_MS));
};

const isOwn = (identity) => Boolean(identity) && identity === props.room?.localParticipant?.identity;

// Solo el agente de subtítulos publica en estos tópicos: lo que mande cualquier otro participante
// (subtítulos inventados a nombre de otro) se descarta
const isAgentIdentity = (identity) => Boolean(identity) && props.room?.remoteParticipants?.get?.(identity)?.isAgent === true;

const speakerLine = (identity, name) => {
  const userId = Number(String(identity).replace(/^user-/, '')) || identity;
  return { speaker: name || identity, color: getAvatarColor(userId) };
};

const markFinalized = (id) => {
  finalized.add(id);
  if (finalized.size > MAX_FINALIZED) finalized.delete(finalized.values().next().value);
};

// Frase terminada (y traducida si hacía falta): reemplaza el interim de esa frase
const onCaption = async (reader, participantInfo) => {
  if (!isAgentIdentity(participantInfo?.identity)) return;
  const attributes = reader.info?.attributes || {};
  const text = (await reader.readAll()).trim();
  if (!text) return;
  // Solo el idioma elegido; y lo que dice uno mismo no se muestra
  if (attributes.language !== props.language) return;
  if (isOwn(attributes.speaker_identity)) return;

  const speakerIdentity = attributes.speaker_identity || participantInfo?.identity || '';
  const id = attributes['lk.segment_id'] || `${Date.now()}-${Math.random()}`;
  markFinalized(id);
  upsertLine({ id, interim: false, text, ...speakerLine(speakerIdentity, attributes.speaker_name) });
};

const decoder = new TextDecoder();

// Lo que se va diciendo: en el idioma original, atenuado, palabra a palabra
const onData = (payload, participant, kind, topic) => {
  if (topic !== INTERIM_TOPIC || !props.showInterim) return;
  if (!participant?.isAgent) return;
  let data;
  try {
    data = JSON.parse(decoder.decode(payload));
  } catch {
    return;
  }
  const text = String(data?.text || '').trim();
  if (data?.type !== 'interim' || !text || !data.segment_id) return;
  if (isOwn(data.speaker_identity)) return;
  // Llegó tarde: esa frase ya tiene su texto final (o su traducción)
  if (finalized.has(data.segment_id)) return;
  upsertLine({ id: data.segment_id, interim: true, text, ...speakerLine(data.speaker_identity, data.speaker_name) });
};

const register = (room) => {
  if (registeredRoom === room) return;
  unregister();
  if (!room) return;
  room.registerTextStreamHandler(CAPTIONS_TOPIC, onCaption);
  room.on(RoomEvent.DataReceived, onData);
  registeredRoom = room;
};

const unregister = () => {
  try { registeredRoom?.unregisterTextStreamHandler(CAPTIONS_TOPIC); } catch { /* ya no estaba */ }
  registeredRoom?.off?.(RoomEvent.DataReceived, onData);
  registeredRoom = null;
};

const clearLines = (predicate = () => true) => {
  for (const line of lines.value.filter(predicate)) removeLine(line.id);
};

watch(() => props.room, register, { immediate: true });
// Al cambiar de idioma no se mezclan subtítulos de dos idiomas
watch(() => props.language, () => clearLines());
// Si se apagan los interims, se van los que estaban en pantalla
watch(() => props.showInterim, (show) => { if (!show) clearLines(line => line.interim); });

onBeforeUnmount(() => {
  unregister();
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
});
</script>

<style lang="scss" scoped>
.subtitles {
  position: absolute;
  left: 50%;
  // Justo encima de la botonera (CallView mide su alto en --call-controls-height)
  bottom: calc(var(--call-controls-height, 64px) + max(16px, env(safe-area-inset-bottom)) + 10px);
  z-index: 3;
  width: min(92%, 860px);
  transform: translateX(-50%);
  pointer-events: none;
  text-align: center;
}

// Una línea debajo de la otra, cada una del ancho de su texto
.subtitles__line {
  display: table;
  margin: 3px auto;
  padding: 4px 12px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  font-size: clamp(0.95rem, 2.4vw, 1.25rem);
  line-height: 1.4;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6);
  overflow-wrap: anywhere;
  transition: opacity 0.2s ease;

  // Todavía hablando: texto original, atenuado
  &.is-interim {
    opacity: 0.6;
    font-style: italic;
  }
}

.subtitles__speaker {
  margin-right: 4px;
  font-weight: 700;
  font-style: normal;
  filter: brightness(1.6);
}

.subtitle-enter-from,
.subtitle-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.subtitle-enter-active,
.subtitle-leave-active {
  transition: all 0.2s ease;
}
</style>
