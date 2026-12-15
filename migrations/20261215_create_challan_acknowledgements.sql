CREATE TABLE IF NOT EXISTS challan_acknowledgements (
  id INT NOT NULL AUTO_INCREMENT,
  challan_id INT NOT NULL,
  token CHAR(64) NOT NULL,
  status ENUM('pending', 'acknowledged') NOT NULL DEFAULT 'pending',
  acknowledged_by INT NULL,
  acknowledged_at DATETIME NULL,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_challan_ack_challan_id (challan_id),
  UNIQUE KEY uq_challan_ack_token (token),
  KEY idx_challan_ack_status (status),
  KEY idx_challan_ack_user (acknowledged_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Backfill unique acknowledgement links for delivery challans that already exist.
INSERT IGNORE INTO challan_acknowledgements (challan_id, token, status)
SELECT id, LOWER(REPLACE(UUID(), '-', '')), 'pending'
FROM delivery_challans;
