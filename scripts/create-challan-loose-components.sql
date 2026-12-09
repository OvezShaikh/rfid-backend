-- Additive UAT migration: associate unassembled loose assets with a delivery challan.
-- No existing tables or records are altered or deleted.
CREATE TABLE IF NOT EXISTS challan_loose_components (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  challan_id BIGINT UNSIGNED NOT NULL,
  asset_id VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_challan_loose_asset (challan_id, asset_id),
  KEY idx_challan_loose_challan_id (challan_id),
  KEY idx_challan_loose_asset_id (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
