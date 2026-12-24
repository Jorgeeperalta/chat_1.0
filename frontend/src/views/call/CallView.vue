<!--
 * @file CallView.vue
 * @description Videollamada de una conversación: grilla de participantes, subtítulos traducidos
 * y controles (micrófono, cámara, pantalla compartida, subtítulos, idioma y colgar).
 * ?join=1 al sumarse a una llamada en curso (no vuelve a sonarle a los demás).
 * ?from=push abierta desde la notificación: primero Aceptar/Rechazar. Ese toque es el que el
 * navegador exige para reproducir audio; sin él la llamada conectaba pero sin sonido.
 -->

<template>
  <div class="call-view" :style="{ '--call-controls-height': `${controlsHeight}px` }">
    <!-- Encabezado -->
    <header class="call-header">
      <v-btn icon="mdi-chevron-down" variant="text" color="white" :aria-label="$t('call.backToChat')" @click="hangUp" />
      <div class="call-header__title">
        <h1>{{ title }}</h1>
        <span>{{ statusText }}</span>
      </div>
    </header>

    <!-- Abierta desde la notificación: llamada entrante (el toque en Aceptar habilita el audio) -->
    <div v-if="phase === 'ringing'" class="call-center call-ringing">
      <v-avatar size="96" color="primary" class="call-ringing__avatar mb-4">
        <v-icon icon="mdi-video" size="44" />
      </v-avatar>
      <p class="text-h6">{{ title }}</p>
      <p class="text-body-2 call-ringing__subtitle mb-8">{{ $t('call.incoming') }}</p>
      <div class="d-flex justify-center ga-10">
        <div class="text-center">
          <v-btn icon="mdi-phone-hangup" color="error" size="x-large" :aria-label="$t('call.decline')" @click="declineFromPush" />
          <div class="text-caption mt-2">{{ $t('call.decline') }}</div>
        </div>
        <div class="text-center">
          <v-btn icon="mdi-video" color="success" size="x-large" :aria-label="$t('call.accept')" @click="acceptFromPush" />
          <div class="text-caption mt-2">{{ $t('call.accept') }}</div>
        </div>
      </div>
    </div>

    <!-- Conectando / error -->
    <div v-else-if="phase !== 'in-call'" class="call-center">
      <template v-if="phase === 'error'">
        <v-icon icon="mdi-video-off-outline" size="48" color="white" />
        <p class="mt-3">{{ errorText }}</p>
        <v-btn color="white" variant="tonal" class="mt-4" @click="hangUp">{{ $t('call.backToChat') }}</v-btn>
      </template>
      <template v-else>
        <v-progress-circular indeterminate color="white" size="48" />
        <p class="mt-3">{{ $t('call.connecting') }}</p>
      </template>
    </div>

    <!-- Participantes: destacado (una baldosa grande + tira de miniaturas) -->
    <main v-else-if="layout === 'spotlight'" class="call-stage" data-test="call-stage">
      <div class="call-stage__main">
        <ParticipantTile
          :key="focusedTile.key"
          :participant="focusedTile.participant"
          :source="focusedTile.source"
          :is-local="focusedTile.isLocal"
          :speaking="activeSpeakers.has(focusedTile.participant.identity) && focusedTile.source === 'camera'"
          :revision="revision"
          :data-tile="focusedTile.key"
          class="call-stage__focused"
        />
      </div>
      <div class="call-stage__strip">
        <ParticipantTile
          v-for="tile in otherTiles"
          :key="tile.key"
          :participant="tile.participant"
          :source="tile.source"
          :is-local="tile.isLocal"
          :speaking="activeSpeakers.has(tile.participant.identity) && tile.source === 'camera'"
          :revision="revision"
          :data-tile="tile.key"
          :title="$t('call.focus')"
          class="call-stage__thumb"
          role="button"
          tabindex="0"
          @click="focusTile(tile)"
          @keydown.enter="focusTile(tile)"
        />
      </div>
    </main>

    <!-- Participantes: cuadrícula (tocar una baldosa la destaca) -->
    <main v-else class="call-grid" :class="`call-grid--${Math.min(tiles.length, 6)}`" data-test="call-grid">
      <ParticipantTile
        v-for="tile in tiles"
        :key="tile.key"
        :participant="tile.participant"
        :source="tile.source"
        :is-local="tile.isLocal"
        :speaking="activeSpeakers.has(tile.participant.identity) && tile.source === 'camera'"
        :revision="revision"
        :data-tile="tile.key"
        :class="{ 'call-grid__tile--clickable': tiles.length > 1 }"
        @click="tiles.length > 1 && focusTile(tile)"
      />
      <p v-if="tiles.length === 1" class="call-waiting">{{ $t('call.waiting') }}</p>
    </main>

    <SubtitlesOverlay
      :room="room"
      :language="subtitleLanguage"
      :enabled="subtitlesOn && phase === 'in-call'"
      :show-interim="interimOn"
    />

    <!-- El navegador bloqueó el audio hasta que se toque la pantalla: aviso grande, imposible de pasar por alto -->
    <div v-if="audioBlocked && phase === 'in-call'" class="call-audio-unlock" @click="startAudio">
      <v-btn color="warning" size="x-large" prepend-icon="mdi-volume-high" @click.stop="startAudio">
        {{ $t('call.enableAudio') }}
      </v-btn>
      <p class="mt-3 text-body-2">{{ $t('call.audioBlockedHint') }}</p>
    </div>

    <!-- Controles -->
    <footer v-if="phase === 'in-call'" ref="controlsEl" class="call-controls">
      <v-btn
        :icon="micEnabled ? 'mdi-microphone' : 'mdi-microphone-off'"
        :color="micEnabled ? 'grey-darken-3' : 'error'"
        :aria-label="micEnabled ? $t('call.muteMic') : $t('call.unmuteMic')"
        :title="micEnabled ? $t('call.muteMic') : $t('call.unmuteMic')"
        @click="toggleMicrophone"
      />
      <v-btn
        :icon="cameraEnabled ? 'mdi-video' : 'mdi-video-off'"
        :color="cameraEnabled ? 'grey-darken-3' : 'error'"
        :aria-label="cameraEnabled ? $t('call.cameraOff') : $t('call.cameraOn')"
        :title="cameraEnabled ? $t('call.cameraOff') : $t('call.cameraOn')"
        @click="toggleCamera"
      />
      <v-btn
        v-if="canShareScreen"
        icon="mdi-monitor-share"
        :color="screenSharing ? 'primary' : 'grey-darken-3'"
        :aria-label="screenSharing ? $t('call.stopShare') : $t('call.shareScreen')"
        :title="screenSharing ? $t('call.stopShare') : $t('call.shareScreen')"
        @click="toggleScreenShare"
      />
      <v-btn
        v-if="tiles.length > 1"
        :icon="layout === 'spotlight' ? 'mdi-view-grid-outline' : 'mdi-view-split-horizontal'"
        color="grey-darken-3"
        :aria-label="layout === 'spotlight' ? $t('call.layoutGrid') : $t('call.layoutSpotlight')"
        :title="layout === 'spotlight' ? $t('call.layoutGrid') : $t('call.layoutSpotlight')"
        data-test="call-layout"
        @click="toggleLayout"
      />
      <v-btn
        :icon="subtitlesOn ? 'mdi-closed-caption' : 'mdi-closed-caption-outline'"
        :color="subtitlesOn ? 'primary' : 'grey-darken-3'"
        :aria-label="subtitlesOn ? $t('call.subtitlesOff') : $t('call.subtitlesOn')"
        :title="subtitlesOn ? $t('call.subtitlesOff') : $t('call.subtitlesOn')"
        @click="toggleSubtitles"
      />
      <v-menu location="top">
        <template #activator="{ props: menuProps }">
          <v-btn
            v-bind="menuProps"
            color="grey-darken-3"
            class="call-language-btn"
            :aria-label="$t('call.subtitleLanguage')"
            :title="$t('call.subtitleLanguage')"
          >
            <v-icon icon="mdi-translate" start />
            {{ subtitleLanguage.toUpperCase() }}
          </v-btn>
        </template>
        <v-list density="compact">
          <v-list-subheader>{{ $t('call.subtitleLanguage') }}</v-list-subheader>
          <v-list-item
            v-for="option in SUBTITLE_LANGUAGES"
            :key="option.code"
            :title="option.name"
            :active="option.code === subtitleLanguage"
            @click="changeSubtitleLanguage(option.code)"
          />
          <v-divider class="my-1" />
          <!-- Mientras hablan: lo que van diciendo en su idioma (atenuado), antes de la traducción -->
          <v-list-item
            :prepend-icon="interimOn ? 'mdi-checkbox-marked' : 'mdi-checkbox-blank-outline'"
            :title="$t('call.liveCaptions')"
            :subtitle="$t('call.liveCaptionsHint')"
            data-test="call-live-captions"
            @click="toggleInterim"
          />
        </v-list>
      </v-menu>
      <v-btn icon="mdi-phone-hangup" color="error" :aria-label="$t('call.hangUp')" :title="$t('call.hangUp')" @click="hangUp" />
    </footer>

    <v-snackbar v-model="mediaWarning" color="warning" timeout="6000" location="top">
      {{ $t('call.mediaError') }}
    </v-snackbar>

    <!-- Conectado pero sin micrófono publicado: nadie te escucha -->
    <v-snackbar :model-value="micPublishFailed && phase === 'in-call'" color="error" timeout="-1" location="top">
      {{ $t('call.micFailed') }}
      <template #actions>
        <v-btn variant="text" @click="retryMicrophone">{{ $t('call.retry') }}</v-btn>
      </template>
    </v-snackbar>

    <!-- Rechazaron mi llamada -->
    <v-snackbar v-model="declinedNotice" color="grey-darken-3" timeout="5000" location="top">
      {{ declinedText }}
    </v-snackbar>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import api from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import { useConversationStore } from '@/stores/conversationStore';
import { useCallStore } from '@/stores/callStore';
import { useLiveKitRoom, Track } from '@/composables/useLiveKitRoom';
import ParticipantTile from '@/components/call/ParticipantTile.vue';
import SubtitlesOverlay from '@/components/call/SubtitlesOverlay.vue';
import { getConversationTitle, getUserDisplayName } from '@/utils/conversationDisplay';

const props = defineProps({
  conversationId: { type: [String, Number], required: true },
});

// Cada idioma con su propio nombre (así se reconoce aunque la app esté en otro idioma)
const SUBTITLE_LANGUAGES = [
  // Los mismos idiomas que ofrece el registro (debe coincidir con backend y agente)
  { code: 'es', name: 'Español' },
  { code: 'en', name: 'English' },
  { code: 'pt', name: 'Português' },
  { code: 'fr', name: 'Français' },
  { code: 'it', name: 'Italiano' },
  { code: 'de', name: 'Deutsch' },
  { code: 'ru', name: 'Русский' },
  { code: 'zh', name: '中文' },
  { code: 'ja', name: '日本語' },
];
const CAPTIONS_LANGUAGE_ATTRIBUTE = 'captions_language';
const SUBTITLES_KEY = 'chat_app_subtitles_on';
const INTERIM_KEY = 'chat_app_subtitles_interim';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const conversationStore = useConversationStore();
const callStore = useCallStore();

const {
  room, state, error, mediaError, participants, activeSpeakers, revision,
  micEnabled, cameraEnabled, screenSharing, audioBlocked, micPublishFailed,
  connect, leave, toggleMicrophone, toggleCamera, toggleScreenShare, startAudio, retryMicrophone,
} = useLiveKitRoom();

// ringing: abierta desde la notificación, esperando Aceptar/Rechazar
const phase = ref(route.query.from === 'push' ? 'ringing' : 'connecting'); // ringing | connecting | in-call | error
const declinedNotice = ref(false);
const declinedText = ref('');
const errorText = ref('');
const subtitleLanguage = ref(authStore.user?.subtitle_language || 'es');
const subtitlesOn = ref((() => {
  try { return localStorage.getItem(SUBTITLES_KEY) !== '0'; } catch { return true; }
})());
// Mostrar lo que van diciendo mientras hablan (activado por defecto)
const interimOn = ref((() => {
  try { return localStorage.getItem(INTERIM_KEY) !== '0'; } catch { return true; }
})());
const toggleInterim = () => {
  interimOn.value = !interimOn.value;
  try { localStorage.setItem(INTERIM_KEY, interimOn.value ? '1' : '0'); } catch { /* sin almacenamiento */ }
};
const mediaWarning = ref(false);

// Alto real de la botonera: los subtítulos van siempre por encima (aunque ocupe dos filas)
const controlsEl = ref(null);
const controlsHeight = ref(64);
const controlsObserver = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(([entry]) => { controlsHeight.value = Math.ceil(entry.target.offsetHeight); })
  : null;
watch(controlsEl, (element, previous) => {
  if (previous) controlsObserver?.unobserve(previous);
  if (element) controlsObserver?.observe(element);
});
onBeforeUnmount(() => controlsObserver?.disconnect());
const canShareScreen = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getDisplayMedia);

const conversation = computed(() =>
  conversationStore.conversations?.find?.(item => Number(item.id) === Number(props.conversationId)) || null
);
const title = computed(() => (conversation.value ? getConversationTitle(conversation.value, authStore.user?.id) : t('call.title')));

const statusText = computed(() => {
  if (state.value === 'reconnecting') return t('call.reconnecting');
  if (phase.value !== 'in-call') return t('call.connecting');
  return t('call.participants', { n: participants.value.length });
});

// Una baldosa por cámara y otra por cada pantalla compartida (la pantalla va primero)
const tiles = computed(() => {
  const localIdentity = room.value?.localParticipant?.identity;
  const list = [];
  for (const participant of participants.value) {
    const isLocal = participant.identity === localIdentity;
    if (participant.getTrackPublication(Track.Source.ScreenShare)) {
      list.unshift({ key: `${participant.identity}-screen`, participant, source: 'screen', isLocal });
    }
    list.push({ key: `${participant.identity}-camera`, participant, source: 'camera', isLocal });
  }
  return list;
});

// Vista: con una pantalla compartida, por defecto se destaca la pantalla (en la cuadrícula
// quedaba del mismo tamaño que las cámaras: un tercio o un cuarto de la pantalla).
// auto = destacado si alguien comparte pantalla; si no, cuadrícula. Tocar una baldosa la destaca.
const layoutMode = ref('auto'); // auto | grid | spotlight
const pinnedKey = ref(null);
const screenTiles = computed(() => tiles.value.filter(tile => tile.source === 'screen'));
const layout = computed(() => {
  if (tiles.value.length < 2) return 'grid';
  if (layoutMode.value === 'auto') return screenTiles.value.length ? 'spotlight' : 'grid';
  return layoutMode.value;
});
// La destacada: la que eligió; si no, la pantalla compartida; si no, alguien que no soy yo
const focusedTile = computed(() => tiles.value.find(tile => tile.key === pinnedKey.value)
  || screenTiles.value[0]
  || tiles.value.find(tile => !tile.isLocal)
  || tiles.value[0]);
const otherTiles = computed(() => tiles.value.filter(tile => tile.key !== focusedTile.value?.key));

const focusTile = (tile) => {
  pinnedKey.value = tile.key;
  layoutMode.value = 'spotlight';
};
const toggleLayout = () => {
  layoutMode.value = layout.value === 'spotlight' ? 'grid' : 'spotlight';
};
// Alguien empieza a compartir pantalla: se la muestra destacada
watch(() => screenTiles.value.map(tile => tile.key).join(','), (keys, previous) => {
  const started = keys.split(',').filter(key => key && !String(previous || '').split(',').includes(key));
  if (!started.length) return;
  pinnedKey.value = started[0];
  layoutMode.value = 'auto';
});

watch(mediaError, (value) => { if (value) mediaWarning.value = true; });
watch(state, (value) => {
  if (value === 'disconnected' && phase.value === 'in-call') router.replace(chatRoute());
});

const chatRoute = () => ({ name: 'conversation', params: { conversationId: props.conversationId } });

// Un doble toque en Aceptar (o Aceptar + montaje) no tiene que abrir dos conexiones
let joining = false;

const join = async () => {
  if (joining || phase.value === 'in-call') return;
  joining = true;
  try {
    const conversationId = Number(props.conversationId);
    const created = await api.post('/api/rooms', { conversationId, notify: route.query.join !== '1' });
    const { data } = await api.post('/api/livekit/token', { roomName: created.data.roomName });
    subtitleLanguage.value = data.subtitleLanguage || subtitleLanguage.value;
    await connect(data.url, data.token);
    phase.value = 'in-call';
    // Si hubo un toque (Aceptar / Unirse), se aprovecha para habilitar el audio ya mismo
    if (audioBlocked.value) await startAudio().catch(() => {});
  } catch (joinError) {
    const status = joinError.response?.status;
    const code = joinError.response?.data?.error;
    errorText.value = status === 503 ? t('call.notConfigured')
      : ['blocked', 'blocked_by_you'].includes(code) ? t(`moderation.errors.${code}`)
        : status === 403 ? t('call.notMember')
          : t('call.connectError');
    phase.value = 'error';
    console.error('Error al entrar a la videollamada:', joinError, error.value);
  } finally {
    joining = false;
  }
};

const toggleSubtitles = () => {
  subtitlesOn.value = !subtitlesOn.value;
  try { localStorage.setItem(SUBTITLES_KEY, subtitlesOn.value ? '1' : '0'); } catch { /* sin almacenamiento */ }
};

// Se guarda en el perfil y se avisa al agente (atributo del participante) sin salir de la llamada
const changeSubtitleLanguage = async (code) => {
  subtitleLanguage.value = code;
  if (!subtitlesOn.value) toggleSubtitles();
  try {
    await Promise.all([
      api.patch('/api/user/preferences', { subtitle_language: code }),
      room.value?.localParticipant.setAttributes({ [CAPTIONS_LANGUAGE_ATTRIBUTE]: code }),
    ]);
    if (authStore.user) {
      authStore.user = { ...authStore.user, subtitle_language: code };
      authStore.saveAuth();
    }
  } catch (saveError) {
    console.error('No se pudo cambiar el idioma de los subtítulos:', saveError);
  }
};

// Si soy quien llama y todavía le sonaba a alguien, se corta el timbre en todos lados
// (el servidor no hace nada si no era quien llamó)
const cancelRinging = () => {
  api.post(`/api/rooms/${Number(props.conversationId)}/cancel`, {}, { silent: true }).catch(() => {});
};

const hangUp = async () => {
  cancelRinging();
  await leave();
  router.replace(chatRoute());
};

/**
 * Habilita el audio dentro del toque del usuario (el navegador lo exige): un AudioContext
 * reanudado y un audio silencioso. Después LiveKit ya puede reproducir a los demás.
 */
const unlockAudio = () => {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      const context = new AudioContextClass();
      context.resume?.().finally(() => setTimeout(() => context.close?.().catch(() => {}), 1000));
    }
    const silent = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=');
    silent.play().catch(() => {});
  } catch { /* sin audio */ }
};

const acceptFromPush = () => {
  unlockAudio();
  phase.value = 'connecting';
  join();
};

const declineFromPush = async () => {
  await callStore.decline(Number(props.conversationId));
  router.replace(chatRoute());
};

// Me rechazaron: aviso; en un chat privado sin nadie más en la sala, la llamada termina
let declinedTimer = null;
watch(() => callStore.declined, async (data) => {
  if (!data || Number(data.conversationId) !== Number(props.conversationId)) return;
  declinedText.value = t('call.declinedBy', { name: getUserDisplayName(data.user) });
  declinedNotice.value = true;
  const alone = participants.value.length <= 1;
  if (data.everyoneDeclined && alone && conversation.value?.type !== 'group') {
    clearTimeout(declinedTimer);
    declinedTimer = setTimeout(async () => {
      if (participants.value.length > 1) return;
      await leave();
      router.replace(chatRoute());
    }, 2000);
  }
});

onMounted(() => {
  callStore.dismiss(Number(props.conversationId));
  // Abierta directo (aviso o notificación): sin la lista de chats no hay nombre para el título
  if (!conversation.value) conversationStore.fetchConversations().catch(() => {});
  if (phase.value !== 'ringing') join();
});

// Salir de la pantalla sin colgar (atrás del navegador): también corta el timbre
onBeforeUnmount(() => {
  clearTimeout(declinedTimer);
  cancelRinging();
});
</script>

<style lang="scss" scoped>
.call-view {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: #12151c;
  color: #fff;
}

.call-header {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: max(8px, env(safe-area-inset-top)) 12px 4px;

  &__title {
    min-width: 0;

    h1 {
      overflow: hidden;
      font-size: 1.05rem;
      font-weight: 600;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    span {
      font-size: 0.8rem;
      opacity: 0.75;
    }
  }
}

.call-center {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
}

.call-grid {
  position: relative;
  display: grid;
  flex: 1;
  min-height: 0;
  gap: 8px;
  padding: 8px 8px calc(var(--call-controls-height, 64px) + 24px);
  grid-auto-rows: 1fr;

  &--1 { grid-template-columns: 1fr; }
  &--2 { grid-template-columns: 1fr; }
  &--3, &--4 { grid-template-columns: repeat(2, 1fr); }
  &--5, &--6 { grid-template-columns: repeat(2, 1fr); }

  @media (min-width: 900px) {
    &--2 { grid-template-columns: repeat(2, 1fr); }
    &--5, &--6 { grid-template-columns: repeat(3, 1fr); }
  }
}

.call-grid__tile--clickable {
  cursor: pointer;
}

// Destacado: la baldosa grande ocupa todo y las demás van en una tira de miniaturas
// (abajo en vertical; al costado en pantallas apaisadas)
.call-stage {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  gap: 8px;
  padding: 8px 8px calc(var(--call-controls-height, 64px) + 24px);

  &__main {
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;

    > * {
      flex: 1;
    }
  }

  &__strip {
    display: flex;
    flex: 0 0 auto;
    gap: 8px;
    overflow-x: auto;
    overflow-y: hidden;
  }

  &__thumb {
    flex: 0 0 auto;
    width: 120px;
    height: 90px;
    cursor: pointer;

    :deep(.v-avatar) {
      width: 40px !important;
      height: 40px !important;
    }
  }

  @media (orientation: landscape) and (min-width: 600px) {
    flex-direction: row;

    &__strip {
      flex-direction: column;
      overflow-x: hidden;
      overflow-y: auto;
    }

    &__thumb {
      width: 180px;
      height: 112px;
    }
  }
}

.call-waiting {
  position: absolute;
  top: 16px;
  left: 50%;
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.5);
  font-size: 0.85rem;
  transform: translateX(-50%);
}

.call-audio-unlock {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  text-align: center;
  background: rgba(10, 12, 18, 0.72);
  cursor: pointer;
}

.call-ringing__avatar {
  animation: call-ring 1.2s ease-in-out infinite;
}

.call-ringing__subtitle {
  opacity: 0.75;
}

@keyframes call-ring {
  0%, 100% { box-shadow: 0 0 0 0 rgba(76, 175, 80, 0.5); }
  50% { box-shadow: 0 0 0 18px rgba(76, 175, 80, 0); }
}

// Centrada con margin auto: con left:50% el navegador le da solo la mitad del ancho
// y en el celular los botones pasaban a dos filas, tapando los subtítulos
.call-controls {
  position: absolute;
  right: 0;
  bottom: max(16px, env(safe-area-inset-bottom));
  left: 0;
  z-index: 4;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  width: fit-content;
  max-width: calc(100% - 16px);
  margin: 0 auto;
  padding: 8px 12px;
  border-radius: 28px;
  background: rgba(0, 0, 0, 0.45);
}

.call-language-btn {
  height: 48px !important;
  border-radius: 999px;
}

// Celular: botones un poco más chicos, para que entren en una fila
@media (max-width: 480px) {
  .call-controls {
    gap: 6px;
    padding: 6px 8px;
  }

  .call-controls :deep(.v-btn--icon) {
    width: 44px;
    height: 44px;
  }

  .call-language-btn {
    height: 44px !important;
    min-width: 0 !important;
    padding: 0 10px !important;
  }
}
</style>
