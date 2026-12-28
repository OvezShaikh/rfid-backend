-- UnoTrace SMS foundation. This file is intentionally NOT executed by deployment.
-- Review and apply manually to the intended RFID database only after approval.
CREATE TABLE IF NOT EXISTS sms_settings (
  id TINYINT UNSIGNED NOT NULL,
  mode ENUM('mock', 'modem') NOT NULL DEFAULT 'mock',
  modem_port VARCHAR(32) NULL,
  modem_baud_rate INT UNSIGNED NOT NULL DEFAULT 9600,
  updated_by INT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  CONSTRAINT chk_sms_settings_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO sms_settings (id, mode, modem_baud_rate) VALUES (1, 'mock', 9600);

CREATE TABLE IF NOT EXISTS sms_templates (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_key VARCHAR(80) NOT NULL,
  name VARCHAR(120) NOT NULL,
  body_text VARCHAR(1600) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sms_templates_event_key (event_key),
  KEY idx_sms_templates_active (is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sms_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  phone_number VARCHAR(20) NOT NULL,
  message_text VARCHAR(1600) NOT NULL,
  status ENUM('simulated', 'pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  provider_message_id VARCHAR(120) NULL,
  error_message VARCHAR(500) NULL,
  created_by INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_sms_log_created_at (created_at),
  KEY idx_sms_log_status (status),
  KEY idx_sms_log_phone (phone_number)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
