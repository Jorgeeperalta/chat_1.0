/**
 * @file Servicio de limpieza periódica
 * @description Borra datos vencidos que si no crecerían para siempre: traducciones vencidas de la
 * caché, sesiones viejas y enlaces de recuperación de contraseña (con email e IP) ya vencidos.
 * Corre un rato después de arrancar y después una vez por día.
 *
 * No toca practice_logs: todavía no se leen, pero son la base de rachas e insignias.
 */

const { Op } = require('sequelize');
const { models } = require('../models');
const logger = require('../utils/logger');

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 5 * 60 * 1000; // no competir con el arranque
// Los enlaces vencen a los pocos minutos; un día de margen para revisar un problema reciente
const RESET_TOKEN_KEEP_MS = DAY_MS;

let timer = null;

/**
 * Una pasada de limpieza. Cada parte es independiente: si una falla, las demás corren igual.
 * @returns {Promise<{translations: number, sessions: number, resetTokens: number}>}
 */
const runOnce = async () => {
  const result = { translations: 0, sessions: 0, resetTokens: 0 };
  const steps = [
    ['translations', () => models.TranslationCache.cleanupExpired()],
    ['sessions', () => models.UserSession.cleanupExpired()],
    ['resetTokens', () => models.PasswordResetToken.destroy({
      where: { expires_at: { [Op.lt]: new Date(Date.now() - RESET_TOKEN_KEEP_MS) } },
    })],
  ];
  for (const [key, step] of steps) {
    try {
      result[key] = Number(await step()) || 0;
    } catch (error) {
      logger.error(`⚠️ Limpieza de ${key} falló: ${error.message}`);
    }
  }
  logger.info(`🧹 Limpieza diaria: ${result.translations} traducciones, ${result.sessions} sesiones, ${result.resetTokens} enlaces de recuperación`);
  return result;
};

/** Programa la limpieza (una sola vez por proceso). Los timers no impiden que el proceso termine. */
const start = () => {
  if (timer) return;
  timer = setTimeout(function tick() {
    runOnce().finally(() => {
      timer = setTimeout(tick, DAY_MS);
      timer.unref?.();
    });
  }, FIRST_RUN_DELAY_MS);
  timer.unref?.();
};

const stop = () => {
  clearTimeout(timer);
  timer = null;
};

module.exports = { runOnce, start, stop };
