-- ============================================
-- 009: Modo práctica de idioma en notas de voz
-- (el servidor lo crea solo al arrancar: ensureSchema en backend/src/models/index.js;
--  este archivo queda como respaldo para aplicarlo a mano)
-- ============================================

-- Frases de la transcripción con tiempos en segundos: [{"start":0.0,"end":2.4,"text":"..."}]
ALTER TABLE messages ADD COLUMN transcription_segments JSON NULL;

-- Traducción y guía de pronunciación por nota de voz e idioma (caché de Mistral)
CREATE TABLE IF NOT EXISTS voice_practice (
    id INT AUTO_INCREMENT PRIMARY KEY,
    message_id INT NOT NULL,
    language_id INT NOT NULL,
    segments JSON NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_voice_practice_message_language (message_id, language_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Registro de prácticas (base para rachas, XP e insignias)
CREATE TABLE IF NOT EXISTS practice_logs (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    message_id INT NOT NULL,
    language_id INT NOT NULL,
    created_at DATETIME NOT NULL,
    INDEX idx_practice_logs_user_date (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
