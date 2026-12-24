-- ============================================
-- 013: Encuestas en grupos
-- (el servidor crea las tablas y amplía messages.message_type solo al arrancar:
--  ensureSchema en backend/src/models/index.js; este archivo queda como respaldo)
-- Los grupos son conversaciones con type = 'group'; los ids son INT como en el resto del esquema.
-- ============================================

ALTER TABLE messages
    MODIFY COLUMN message_type ENUM('text', 'audio', 'image', 'video', 'file', 'poll') NOT NULL DEFAULT 'text';

CREATE TABLE IF NOT EXISTS polls (
    id INT AUTO_INCREMENT PRIMARY KEY,
    conversation_id INT NOT NULL,
    message_id INT NULL,
    author_id INT NOT NULL,
    question VARCHAR(300) NOT NULL,
    source_language_id INT NULL,
    -- {"en": "Where do we have dinner?", "fr": "..."}
    question_translations JSON NULL,
    anonymous TINYINT(1) NOT NULL DEFAULT 1,
    closes_at DATETIME NULL,
    closed_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    INDEX idx_polls_conversation (conversation_id),
    INDEX idx_polls_message (message_id),
    CONSTRAINT fk_polls_conversation FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    CONSTRAINT fk_polls_author FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS poll_options (
    id INT AUTO_INCREMENT PRIMARY KEY,
    poll_id INT NOT NULL,
    text VARCHAR(100) NOT NULL,
    text_translations JSON NULL,
    position INT NOT NULL DEFAULT 0,
    INDEX idx_poll_options_poll (poll_id),
    CONSTRAINT fk_poll_options_poll FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS poll_votes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    poll_id INT NOT NULL,
    option_id INT NOT NULL,
    user_id INT NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_poll_vote_per_user (poll_id, user_id),
    INDEX idx_poll_votes_option (option_id),
    CONSTRAINT fk_poll_votes_poll FOREIGN KEY (poll_id) REFERENCES polls(id) ON DELETE CASCADE,
    CONSTRAINT fk_poll_votes_option FOREIGN KEY (option_id) REFERENCES poll_options(id) ON DELETE CASCADE,
    CONSTRAINT fk_poll_votes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
