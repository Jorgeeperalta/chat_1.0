-- ============================================
-- 012: Subtítulos de videollamadas en 9 idiomas (se suman portugués, ruso y japonés)
-- (el servidor amplía la columna solo al arrancar: ensureSchema en backend/src/models/index.js;
--  este archivo queda como respaldo para aplicarlo a mano)
-- ============================================
ALTER TABLE users
    MODIFY COLUMN subtitle_language ENUM('es', 'en', 'pt', 'fr', 'it', 'de', 'ru', 'zh', 'ja') DEFAULT NULL;
