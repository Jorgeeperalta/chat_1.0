/**
 * @file Timbre de llamada entrante
 * @description Suena en loop (dos tonos, como un teléfono) hasta que se llame a stopRingtone().
 * Se genera con Web Audio: no hay archivo que descargar. En iPhone el interruptor de silencio
 * lo apaga solo (el audio web respeta el modo silencio); en el resto se respeta la configuración
 * de sonido/vibración de la app.
 */

const PATTERN_MS = 3000; // 1,2 s de timbre y 1,8 s de silencio
const VIBRATION = [800, 400, 800];

let context = null;
let interval = null;
let vibrationInterval = null;
let gain = null;

const ringOnce = () => {
  if (!context || !gain) return;
  const now = context.currentTime;
  // Dos tonos alternados (440 + 480 Hz, como el timbre clásico), dos ráfagas
  for (const offset of [0, 0.6]) {
    for (const frequency of [440, 480]) {
      const oscillator = context.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      oscillator.connect(gain);
      oscillator.start(now + offset);
      oscillator.stop(now + offset + 0.5);
    }
  }
};

/**
 * Empieza a sonar
 * @param {Object} [options]
 * @param {boolean} [options.sound=true]
 * @param {boolean} [options.vibration=true]
 */
export const startRingtone = ({ sound = true, vibration = true } = {}) => {
  stopRingtone();

  if (sound) {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        context = new AudioContextClass();
        gain = context.createGain();
        gain.gain.value = 0.15;
        gain.connect(context.destination);
        // Si el navegador lo dejó suspendido (sin un toque previo), se intenta reanudar
        context.resume?.().catch(() => {});
        ringOnce();
        interval = setInterval(ringOnce, PATTERN_MS);
      }
    } catch {
      context = null;
    }
  }

  if (vibration && typeof navigator !== 'undefined' && navigator.vibrate) {
    try {
      navigator.vibrate(VIBRATION);
      vibrationInterval = setInterval(() => navigator.vibrate(VIBRATION), PATTERN_MS);
    } catch { /* sin vibración */ }
  }
};

/** Deja de sonar y de vibrar (se puede llamar aunque no esté sonando) */
export const stopRingtone = () => {
  clearInterval(interval);
  clearInterval(vibrationInterval);
  interval = null;
  vibrationInterval = null;
  try { navigator.vibrate?.(0); } catch { /* sin vibración */ }
  if (context) {
    context.close?.().catch(() => {});
    context = null;
    gain = null;
  }
};

/** ¿Está sonando? */
export const isRinging = () => interval !== null || vibrationInterval !== null;
