-- ============================================
-- 010: Sala "Aprender" (práctica de idioma personal)
-- (el servidor la crea solo al arrancar: ensureSchema en backend/src/models/index.js;
--  este archivo queda como respaldo para aplicarlo a mano)
-- ============================================
CREATE TABLE IF NOT EXISTS learn_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    source_type ENUM('audio', 'text') NOT NULL,
    source_text TEXT NOT NULL,
    audio_url VARCHAR(500) NULL,
    target_language_id INT NOT NULL,
    -- [{"start":0.1,"end":1.2,"text":"...","translation":"...","pronunciation":"...","audio_url":"/uploads/audio/tts/..."}]
    segments JSON NOT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    INDEX idx_learn_items_user_date (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
