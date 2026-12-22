<!--
 * @file PracticeSegments.vue
 * @description Lista de frases para practicar, compartida por el Modo práctica (notas de voz del
 * chat) y la sala Aprender:
 *  - mode="practice": se practica el ORIGINAL (lo que otro dijo): original, traducción y guía
 *    para pronunciar el original; ▶ reproduce ese tramo de la nota.
 *  - mode="learn": se practica la TRADUCCIÓN (lo que yo quiero decir en el idioma que aprendo):
 *    traducción, guía para pronunciarla y ▶ con la voz de Mistral; abajo, lo que dije, con mi voz.
-->
<template>
  <div class="practice-segments-wrapper">
    <ol class="practice-segments">
      <li
        v-for="(segment, index) in segments"
        :key="index"
        class="practice-segment"
        :class="{ 'is-current': index === currentIndex && playing }"
      >
        <v-btn
          class="segment-play"
          :icon="isPlaying(index, mainKind(segment)) ? 'mdi-stop' : 'mdi-play'"
          size="small"
          variant="tonal"
          color="primary"
          :disabled="!mainKind(segment)"
          :aria-label="isPlaying(index, mainKind(segment)) ? $t('practice.stop') : $t('practice.listen')"
          @click="toggle(index, mainKind(segment))"
        />

        <div class="segment-texts">
          <template v-if="mode === 'learn'">
            <p class="segment-main">{{ segment.translation || segment.text }}</p>
            <p v-if="segment.pronunciation" class="segment-pronunciation">
              <v-icon icon="mdi-account-voice" size="14" />
              <span :aria-label="$t('practice.pronunciation')">{{ segment.pronunciation }}</span>
            </p>
            <p class="segment-secondary">
              <span class="segment-said">{{ $t('learn.youSaid') }}</span>
              {{ segment.text }}
              <button
                v-if="audioUrl"
                type="button"
                class="segment-own-voice"
                @click="toggle(index, 'original')"
              >
                <v-icon :icon="isPlaying(index, 'original') ? 'mdi-stop' : 'mdi-microphone'" size="14" />
                {{ $t('learn.yourVoice') }}
              </button>
            </p>
          </template>

          <template v-else>
            <p class="segment-main">{{ segment.text }}</p>
            <p v-if="segment.translation" class="segment-secondary">
              <v-icon icon="mdi-translate" size="14" />
              {{ segment.translation }}
            </p>
            <p v-if="segment.pronunciation" class="segment-pronunciation">
              <v-icon icon="mdi-account-voice" size="14" />
              <span :aria-label="$t('practice.pronunciation')">{{ segment.pronunciation }}</span>
            </p>
          </template>
        </div>
      </li>
    </ol>

    <div v-if="segments.length" class="practice-actions">
      <v-btn
        :prepend-icon="playing ? 'mdi-stop' : 'mdi-play-circle-outline'"
        variant="flat"
        color="primary"
        :disabled="!allKind"
        @click="playing ? stop() : playAll(segments, { kind: allKind })"
      >
        {{ playing ? $t('practice.stop') : $t('practice.listenAll') }}
      </v-btn>
      <v-spacer />
      <v-btn
        :prepend-icon="rate === 1 ? 'mdi-speedometer-slow' : 'mdi-speedometer'"
        variant="text"
        @click="toggleSlow"
      >
        {{ rate === 1 ? $t('practice.slow') : $t('practice.normal') }}
      </v-btn>
    </div>
  </div>
</template>

<script setup>
import { computed, toRef } from 'vue';
import { useSegmentPlayer } from '@/composables/useSegmentPlayer';

const props = defineProps({
  segments: { type: Array, default: () => [] },
  /** Grabación original (nota de voz o lo que grabé en Aprender); vacía si fue texto */
  audioUrl: { type: String, default: '' },
  mode: { type: String, default: 'practice' }, // practice | learn
});

const audioUrl = toRef(props, 'audioUrl');
const { currentIndex, currentKind, playing, rate, playSegment, playAll, stop, toggleSlow } = useSegmentPlayer(audioUrl);

// ▶ principal: en Aprender, la voz que dice la traducción (o mi grabación si no hay voz)
const mainKind = (segment) => {
  if (props.mode === 'learn' && segment.audio_url) return 'voice';
  return props.audioUrl ? 'original' : null;
};
const allKind = computed(() => {
  if (props.mode === 'learn' && props.segments.some(segment => segment.audio_url)) return 'voice';
  return props.audioUrl ? 'original' : null;
});

const isPlaying = (index, kind) => playing.value && currentIndex.value === index && currentKind.value === kind;

const toggle = (index, kind) => {
  if (!kind) return;
  if (isPlaying(index, kind)) stop();
  else playSegment(index, props.segments, { kind });
};

defineExpose({ stop });
</script>

<style scoped>
.practice-segments {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.practice-segment {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  transition: background-color 0.2s, border-color 0.2s;
}

.practice-segment.is-current {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}

.segment-play {
  flex-shrink: 0;
}

.segment-texts {
  min-width: 0;
  flex: 1;
}

.segment-texts p {
  margin: 0;
  overflow-wrap: anywhere;
}

.segment-main {
  font-size: 1.05rem;
  font-weight: 600;
}

.segment-secondary {
  margin-top: 4px !important;
  color: rgba(var(--v-theme-on-surface), var(--v-medium-emphasis-opacity));
}

.segment-said {
  font-size: 0.8rem;
  font-weight: 600;
  margin-right: 2px;
}

.segment-own-voice {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 10px;
  font-size: 0.8rem;
  color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}

.segment-pronunciation {
  margin-top: 4px !important;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.9rem;
  color: rgb(var(--v-theme-primary));
  letter-spacing: 0.02em;
}

.practice-actions {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  margin-top: 12px;
  padding: 10px 0 calc(10px + env(safe-area-inset-bottom));
  background: rgb(var(--v-theme-surface));
}
</style>
