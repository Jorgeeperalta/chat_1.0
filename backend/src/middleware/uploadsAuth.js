/**
 * @file Protección de /uploads con cookie de sesión
 * @description Las fotos, audios y adjuntos se cargan con <img>/<audio>, que no pueden mandar el
 * token de la API. Por eso, cuando la app habla con el servidor, se le deja al navegador una cookie
 * (solo para /uploads) que el navegador manda sola al pedir cada archivo.
 *
 * Modos (UPLOADS_AUTH_MODE):
 *  - off:     /uploads público, como antes.
 *  - log:     deja pasar todo, pero cuenta quién llega sin cookie válida (ver /health y el log).
 *             Sirve para confirmar que la cookie llega en todos los navegadores antes de exigirla.
 *  - enforce: sin cookie válida -> 401.
 *
 * La cookie lleva un JWT firmado con una clave distinta de la de la API: no sirve como token de acceso.
 */

const jwt = require('jsonwebtoken');
const config = require('../config');
const logger = require('../utils/logger');

const COOKIE_NAME = 'cx_media';
const COOKIE_PATH = '/uploads';
const MODES = ['off', 'log', 'enforce'];
const RENEW_BEFORE_MS = 24 * 60 * 60 * 1000; // se vuelve a firmar si le queda menos de un día
const LOG_EVERY_MS = 10 * 60 * 1000;

const mode = () => {
  const value = String(config.storage.uploadsAuthMode || 'log').toLowerCase();
  return MODES.includes(value) ? value : 'log';
};

const mediaSecret = () => `${config.jwt.secret}:media`;

const stats = { allowed: 0, missing: 0, invalid: 0, blocked: 0, since: new Date().toISOString() };
const pending = { count: 0, agents: new Set(), folders: new Set() };
let lastLog = 0;

/** Lee una cookie del header (sin cookie-parser) */
const readCookie = (req, name) => {
  const header = req.headers?.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return null; }
    }
  }
  return null;
};

/** @returns {{userId: number, exp: number}|null} */
const verifyMediaToken = (token) => {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, mediaSecret(), { issuer: config.jwt.issuer, algorithms: [config.jwt.algorithm] });
    return decoded?.typ === 'media' && decoded.userId ? decoded : null;
  } catch {
    return null;
  }
};

// Con HTTPS (detrás de IIS, req.secure depende de trust proxy) la cookie va marcada Secure;
// con HTTP no, porque el navegador la descartaría
const cookieOptions = (req, maxAgeMs) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: Boolean(req.secure),
  path: COOKIE_PATH,
  ...(maxAgeMs !== undefined && { maxAge: maxAgeMs }),
});

/**
 * Deja (o renueva) la cookie de /uploads para este usuario. Nunca rompe la respuesta.
 * @param {Object} req
 * @param {Object} res
 * @param {number} userId
 */
const issueMediaCookie = (req, res, userId) => {
  try {
    if (!userId || !config.jwt.secret || typeof res?.cookie !== 'function') return;
    const current = verifyMediaToken(readCookie(req, COOKIE_NAME));
    if (current && current.userId === userId && current.exp * 1000 - Date.now() > RENEW_BEFORE_MS) return;

    const token = jwt.sign({ userId, typ: 'media' }, mediaSecret(), {
      expiresIn: config.jwt.refreshExpiresIn,
      issuer: config.jwt.issuer,
      algorithm: config.jwt.algorithm,
    });
    const { exp } = jwt.decode(token);
    res.cookie(COOKIE_NAME, token, cookieOptions(req, Math.max(0, exp * 1000 - Date.now())));
  } catch (error) {
    logger.error(`⚠️ No se pudo emitir la cookie de archivos: ${error.message}`);
  }
};

/** Borra la cookie (logout) */
const clearMediaCookie = (req, res) => {
  try {
    res.clearCookie(COOKIE_NAME, cookieOptions(req));
  } catch { /* nada que borrar */ }
};

// En modo log: un resumen cada 10 minutos como mucho (navegador y carpeta, nunca el nombre del archivo)
const noteMiss = (req) => {
  pending.count++;
  if (pending.agents.size < 5) pending.agents.add(String(req.headers?.['user-agent'] || '-').slice(0, 120));
  if (pending.folders.size < 5) pending.folders.add(String(req.path || '').split('/')[1] || '-');
  if (Date.now() - lastLog < LOG_EVERY_MS) return;
  lastLog = Date.now();
  logger.warn(`🔒 /uploads sin cookie válida: ${pending.count} pedidos (modo ${mode()}). ` +
    `Carpetas: ${[...pending.folders].join(', ')}. Navegadores: ${[...pending.agents].join(' | ')}`);
  pending.count = 0;
  pending.agents.clear();
  pending.folders.clear();
};

/** Middleware para app.use('/uploads', guard, express.static(...)) */
const guard = (req, res, next) => {
  const current = mode();
  if (current === 'off') return next();

  const raw = readCookie(req, COOKIE_NAME);
  if (verifyMediaToken(raw)) {
    stats.allowed++;
    return next();
  }
  stats[raw ? 'invalid' : 'missing']++;

  if (current === 'enforce') {
    stats.blocked++;
    return res.status(401).json({ error: 'Unauthorized', message: 'Iniciá sesión para ver este archivo' });
  }
  noteMiss(req);
  return next();
};

/** Para /health: cuántos pedidos llegaron con y sin cookie desde que arrancó */
const getStats = () => ({ mode: mode(), ...stats });

module.exports = {
  COOKIE_NAME,
  guard,
  issueMediaCookie,
  clearMediaCookie,
  getStats,
  readCookie,
  verifyMediaToken,
};
