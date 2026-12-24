-- Additive customer contact directory. Existing clients.email / clients.phone remain untouched.
-- Contacts are managed by the existing Super Admin-only /api/clients routes.
-- All notification switches default OFF to prevent unintended customer messages.
-- ON DELETE RESTRICT protects contact records if a client delete is attempted.
CREATE TABLE IF NOT EXISTS client_contacts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  client_id BIGINT NOT NULL,
  contact_name VARCHAR(160) NOT NULL,
  role VARCHAR(100) NULL,
  email VARCHAR(255) NULL,
  phone VARCHAR(30) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  notify_dc_created_email TINYINT(1) NOT NULL DEFAULT 0,
  notify_dc_created_sms TINYINT(1) NOT NULL DEFAULT 0,
  notify_dc_acknowledged_email TINYINT(1) NOT NULL DEFAULT 0,
  notify_dc_acknowledged_sms TINYINT(1) NOT NULL DEFAULT 0,
  notify_mis_email TINYINT(1) NOT NULL DEFAULT 0,
  notify_operational_email TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_client_contacts_client_active (client_id, is_active),
  KEY idx_client_contacts_email (email),
  KEY idx_client_contacts_phone (phone),
  CONSTRAINT fk_client_contacts_client
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
