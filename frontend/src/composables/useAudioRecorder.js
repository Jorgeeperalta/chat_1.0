/**
 * @file useAudioRecorder
 * @description Grabación de audio simple (sala Aprender): empezar, terminar y obtener el archivo.
 * El chat usa su propia grabación en MessageInput (mantener apretado, cancelar deslizando).
 */
import { ref, onBeforeUnmount } from 'vue';
import { getSupportedAudioMimeType, audioExtensionFor } from '@/utils/audioRecording';

const MAX_RECORDING_MS = 2 * 60 * 1000; // dos minutos: el servidor acepta hasta 10 MB

/**
 * @param {Object} [options]
 * @param {number} [options.maxMs] - Corta sola al llegar a esta duración
 * @param {(result: {file: File|null, durationMs: number}) => void} [options.onAutoStop] - Recibe lo grabado si cortó sola
 */
export function useAudioRecorder({ maxMs = MAX_RECORDING_MS, onAutoStop } = {}) {
  const recording = ref(false);
  const elapsed = ref(0); // segundos
  const error = ref(''); // 'unsupported' | 'insecure' | 'denied' | 'failed'

  let recorder = null;
  let stream = null;
  let chunks = [];
  let startedAt = 0;
  let timer = null;
  let resolveStop = null;

  const isSupported = () => typeof window !== 'undefined'
    && typeof window.MediaRecorder !== 'undefined';

  const cleanup = () => {
    clearInterval(timer);
    timer = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    recorder = null;
    recording.value = false;
  };

  /** Pide el micrófono y empieza a grabar. Devuelve false si no se pudo. */
  const start = async () => {
    error.value = '';
    if (recording.value) return true;
    if (!isSupported()) {
      error.value = 'unsupported';
      return false;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      error.value = 'insecure';
      return false;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      error.value = e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : 'failed';
      cleanup();
      return false;
    }

    const preferred = getSupportedAudioMimeType();
    try {
      recorder = new MediaRecorder(stream, {
        ...(preferred && { mimeType: preferred }),
        audioBitsPerSecond: 64000,
      });
    } catch {
      error.value = 'failed';
      cleanup();
      return false;
    }

    chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data?.size > 0) chunks.push(event.data);
    };
    recorder.onstop = () => {
      const mimeType = recorder?.mimeType || preferred || 'audio/webm';
      const durationMs = Date.now() - startedAt;
      const blob = new Blob(chunks, { type: mimeType });
      chunks = [];
      cleanup();
      const file = blob.size
        ? new File([blob], `aprender.${audioExtensionFor(mimeType)}`, { type: mimeType })
        : null;
      resolveStop?.({ file, durationMs });
      resolveStop = null;
    };

    recorder.start();
    startedAt = Date.now();
    elapsed.value = 0;
    recording.value = true;
    timer = setInterval(() => {
      const ms = Date.now() - startedAt;
      elapsed.value = Math.floor(ms / 1000);
      if (ms >= maxMs && !resolveStop) stop().then(result => onAutoStop?.(result));
    }, 250);
    return true;
  };

  /**
   * Termina la grabación
   * @returns {Promise<{file: File|null, durationMs: number}>}
   */
  const stop = () => new Promise((resolve) => {
    if (!recorder || recorder.state === 'inactive') {
      cleanup();
      resolve({ file: null, durationMs: 0 });
      return;
    }
    resolveStop = resolve;
    recorder.stop();
  });

  /** Descarta lo grabado */
  const cancel = () => {
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.stop();
    }
    resolveStop = null;
    chunks = [];
    cleanup();
  };

  onBeforeUnmount(cancel);

  return { recording, elapsed, error, start, stop, cancel };
}
