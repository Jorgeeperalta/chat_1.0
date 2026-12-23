-- ============================================
-- 011: Asistente de IA (tutor de idiomas y ayuda de la app)
-- (el servidor la crea solo al arrancar: ensureSchema en backend/src/models/index.js;
--  este archivo queda como respaldo para aplicarlo a mano)
-- ============================================
CREATE TABLE IF NOT EXISTS ai_messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    role ENUM('user', 'assistant') NOT NULL,
    content TEXT NOT NULL,
    -- 1 = el usuario vació la conversación: no se muestra, pero cuenta para el límite del día
    hidden TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    INDEX idx_ai_messages_user_date (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
