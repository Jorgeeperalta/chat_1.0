-- ============================================
-- 014: Moderación (bloqueos, denuncias y suspensión de cuentas)
-- (el servidor lo aplica solo al arrancar: ensureSchema en backend/src/models/index.js;
--  este archivo queda como respaldo para aplicarlo a mano)
-- ============================================

ALTER TABLE users ADD COLUMN suspended_until DATETIME NULL DEFAULT NULL;

CREATE TABLE IF NOT EXISTS user_blocks (
    id INT AUTO_INCREMENT PRIMARY KEY,
    blocker_id INT NOT NULL,
    blocked_id INT NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY uq_user_blocks_pair (blocker_id, blocked_id),
    INDEX idx_user_blocks_blocked (blocked_id),
    CONSTRAINT fk_user_blocks_blocker FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_user_blocks_blocked FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reports (
    id INT AUTO_INCREMENT PRIMARY KEY,
    type ENUM('message', 'user') NOT NULL,
    reporter_id INT NOT NULL,
    reported_user_id INT NOT NULL,
    message_id INT NULL,
    conversation_id INT NULL,
    -- Organización del denunciado: qué responsable puede moderarla
    organization_id INT NULL,
    reason ENUM('spam', 'harassment', 'sexual', 'violence', 'hate', 'impersonation', 'other') NOT NULL,
    comment VARCHAR(500) NULL,
    -- Copia del mensaje al denunciarlo: {"content": "...", "translated_content": "...", "message_type": "text", ...}
    message_snapshot JSON NULL,
    status ENUM('pending', 'resolved', 'dismissed') NOT NULL DEFAULT 'pending',
    action ENUM('dismiss', 'delete_message', 'suspend', 'deactivate') NULL,
    resolution_note VARCHAR(500) NULL,
    resolved_by INT NULL,
    resolved_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    INDEX idx_reports_status (status, created_at),
    INDEX idx_reports_reported (reported_user_id),
    INDEX idx_reports_organization (organization_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
