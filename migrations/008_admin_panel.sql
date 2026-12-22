-- ============================================
-- 008: Panel de control (roles, planes, organizaciones, invitaciones, auditoría)
-- ============================================
-- La app aplica este cambio sola al arrancar (ensureSchema en backend/src/models/index.js),
-- carga los planes iniciales y da el rol superadmin a los usuarios de SUPERADMIN_USERNAMES (.env).
-- Este archivo queda por si el usuario de la base no tiene permiso de ALTER/CREATE:
-- en ese caso, ejecutarlo una vez desde phpMyAdmin y reciclar el sitio.

ALTER TABLE users
    ADD COLUMN role ENUM('user', 'org_admin', 'superadmin') NOT NULL DEFAULT 'user',
    ADD COLUMN plan_id INT DEFAULT NULL,
    ADD COLUMN organization_id INT DEFAULT NULL;

CREATE TABLE IF NOT EXISTS plans (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(30) NOT NULL,
    name VARCHAR(80) NOT NULL,
    description TEXT DEFAULT NULL,
    price_monthly DECIMAL(10,2) NOT NULL DEFAULT 0,
    currency CHAR(3) NOT NULL DEFAULT 'USD',
    monthly_messages INT DEFAULT NULL,
    monthly_text_chars INT DEFAULT NULL,
    monthly_audio_minutes INT DEFAULT NULL,
    monthly_ocr_pages INT DEFAULT NULL,
    monthly_storage_mb INT DEFAULT NULL,
    monthly_call_minutes INT DEFAULT NULL,
    monthly_caption_minutes INT DEFAULT NULL,
    features JSON DEFAULT NULL,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_plans_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS organizations (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    plan_id INT NOT NULL,
    seats INT NOT NULL DEFAULT 1,
    status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
    created_by INT DEFAULT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS organization_invitations (
    id INT AUTO_INCREMENT PRIMARY KEY,
    organization_id INT NOT NULL,
    email VARCHAR(255) NOT NULL,
    role ENUM('member', 'org_admin') NOT NULL DEFAULT 'member',
    token_hash CHAR(64) NOT NULL,
    invited_by INT DEFAULT NULL,
    expires_at DATETIME NOT NULL,
    accepted_at DATETIME DEFAULT NULL,
    accepted_user_id INT DEFAULT NULL,
    revoked_at DATETIME DEFAULT NULL,
    sent_at DATETIME DEFAULT NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY uq_org_invitation_token (token_hash),
    KEY idx_org_invitation_org (organization_id),
    KEY idx_org_invitation_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_audit_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    admin_user_id INT NOT NULL,
    organization_id INT DEFAULT NULL,
    action VARCHAR(60) NOT NULL,
    target_type VARCHAR(30) DEFAULT NULL,
    target_id INT DEFAULT NULL,
    details JSON DEFAULT NULL,
    created_at DATETIME NOT NULL,
    KEY idx_audit_created (created_at),
    KEY idx_audit_org (organization_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Planes iniciales ("Prueba" es el de todos los usuarios actuales: sin límites)
INSERT INTO plans (code, name, description, price_monthly, is_default, monthly_messages, monthly_text_chars, monthly_audio_minutes, monthly_ocr_pages, monthly_storage_mb, created_at, updated_at) VALUES
    ('prueba',   'Prueba',   'Etapa de prueba: uso libre, sin límites.',                   0,      1, NULL,  NULL,     NULL, NULL, NULL,  NOW(), NOW()),
    ('unitario', 'Unitario', 'Uso personal: profesionales y estudiantes independientes.',  4.99,   0, 1500,  300000,   45,   15,   512,   NOW(), NOW()),
    ('team',     'Team',     'Uso intensivo: equipos, agencias y docentes.',               24.99,  0, 15000, 3000000,  400,  150,  5120,  NOW(), NOW()),
    ('empresas', 'Empresas', 'Límites corporativos, con soporte prioritario.',             119.99, 0, 80000, 16000000, 2000, 800,  51200, NOW(), NOW());

-- Super administrador
UPDATE users SET role = 'superadmin' WHERE username = 'edu36';
