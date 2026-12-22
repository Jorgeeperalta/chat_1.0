/**
 * @file useSegmentPlayer
 * @description Reproduce una nota de voz frase por frase (modo práctica y sala Aprender):
 *   - 'original': el tramo de la frase dentro de la grabación (inicio y fin en segundos);
 *     una frase sin tiempos reproduce el audio entero.
 *   - 'voice': la frase traducida dicha por la voz de Mistral (su propio MP3: segment.audio_url).
 * Se puede escuchar una frase, repetirla o escuchar todas seguidas.
 */
import { ref, onBeforeUnmount } from 'vue';

// Pequeño margen al final: el reconocimiento corta la frase justo en la última sílaba
const END_PADDING_S = 0.15;

/**
 * @param {import('vue').Ref<string>} audioUrl - URL de la grabación original (puede estar vacía)
 */
export function useSegmentPlayer(audioUrl) {
  const currentIndex = ref(-1);
  const currentKind = ref(null); // 'original' | 'voice'
  const playing = ref(false);
  const rate = ref(1);

  let audio = null;
  let audioSrc = null;
  let segments = [];
  let playAllKind = null;
  let stopAt = null;

  const hasSource = (segment, kind) => (kind === 'voice' ? Boolean(segment?.audio_url) : Boolean(audioUrl.value));

  const finishSegment = () => {
    const next = currentIndex.value + 1;
    if (playAllKind && next < segments.length && hasSource(segments[next], playAllKind)) {
      playSegment(next, segments, { kind: playAllKind, keepPlayAll: true });
      return;
    }
    audio?.pause();
    playing.value = false;
    playAllKind = null;
    stopAt = null;
  };

  const onTimeUpdate = () => {
    if (stopAt !== null && audio.currentTime >= stopAt) finishSegment();
  };

  const ensureAudio = (src) => {
    if (audio && audioSrc === src) return audio;
    audio?.pause();
    audio = new Audio(src);
    audioSrc = src;
    audio.preload = 'auto';
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', finishSegment);
    return audio;
  };

  /**
   * Reproduce una frase
   * @param {number} index
   * @param {Array<{start:number|null,end:number|null,audio_url?:string}>} list - Todas las frases
   * @param {Object} [options]
   * @param {'original'|'voice'} [options.kind='original']
   */
  async function playSegment(index, list, { kind = 'original', keepPlayAll = false } = {}) {
    segments = list;
    if (!keepPlayAll) playAllKind = null;
    const segment = list[index];
    if (!segment || !hasSource(segment, kind)) return;

    const isVoice = kind === 'voice';
    const player = ensureAudio(isVoice ? segment.audio_url : audioUrl.value);
    player.playbackRate = rate.value;
    currentIndex.value = index;
    currentKind.value = kind;
    const hasTimes = !isVoice && segment.start !== null && segment.start !== undefined;
    player.currentTime = hasTimes ? segment.start : 0;
    stopAt = hasTimes && segment.end !== null && segment.end !== undefined ? segment.end + END_PADDING_S : null;
    try {
      await player.play();
      playing.value = true;
    } catch {
      playing.value = false;
    }
  }

  /** Todas las frases seguidas, desde la primera */
  const playAll = (list, { kind = 'original' } = {}) => {
    playAllKind = kind;
    const first = list.findIndex(segment => hasSource(segment, kind));
    if (first < 0) return Promise.resolve();
    return playSegment(first, list, { kind, keepPlayAll: true });
  };

  const stop = () => {
    playAllKind = null;
    stopAt = null;
    audio?.pause();
    playing.value = false;
  };

  /** Velocidad normal o lenta (para practicar) */
  const toggleSlow = () => {
    rate.value = rate.value === 1 ? 0.75 : 1;
    if (audio) audio.playbackRate = rate.value;
  };

  onBeforeUnmount(() => {
    stop();
    audio = null;
  });

  return { currentIndex, currentKind, playing, rate, playSegment, playAll, stop, toggleSlow };
}
