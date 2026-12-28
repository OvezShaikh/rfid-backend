-- READ-ONLY verification for the UnoTrace SMS schema.
-- Run against the same database configured in the RFID backend.
-- This script does not create, alter, update, or delete anything.
-- An empty first result set means all required columns are present.
-- An empty second result set means all required indexes are present.
-- The final result set displays the current SMS modem configuration.

SELECT
  'MISSING_COLUMN' AS check_type,
  CONCAT(required.table_name, '.', required.column_name) AS item
FROM (
  SELECT 'sms_settings' AS table_name, 'id' AS column_name UNION ALL
  SELECT 'sms_settings', 'mode' UNION ALL
  SELECT 'sms_settings', 'modem_port' UNION ALL
  SELECT 'sms_settings', 'modem_baud_rate' UNION ALL
  SELECT 'sms_settings', 'updated_by' UNION ALL
  SELECT 'sms_settings', 'updated_at' UNION ALL
  SELECT 'sms_templates', 'id' UNION ALL
  SELECT 'sms_templates', 'event_key' UNION ALL
  SELECT 'sms_templates', 'name' UNION ALL
  SELECT 'sms_templates', 'body_text' UNION ALL
  SELECT 'sms_templates', 'is_active' UNION ALL
  SELECT 'sms_templates', 'created_at' UNION ALL
  SELECT 'sms_templates', 'updated_at' UNION ALL
  SELECT 'sms_log', 'id' UNION ALL
  SELECT 'sms_log', 'phone_number' UNION ALL
  SELECT 'sms_log', 'message_text' UNION ALL
  SELECT 'sms_log', 'event_key' UNION ALL
  SELECT 'sms_log', 'reference_type' UNION ALL
  SELECT 'sms_log', 'reference_id' UNION ALL
  SELECT 'sms_log', 'recipient_key' UNION ALL
  SELECT 'sms_log', 'status' UNION ALL
  SELECT 'sms_log', 'provider_message_id' UNION ALL
  SELECT 'sms_log', 'error_message' UNION ALL
  SELECT 'sms_log', 'created_by' UNION ALL
  SELECT 'sms_log', 'created_at' UNION ALL
  SELECT 'sms_log', 'sent_at' UNION ALL
  SELECT 'client_contacts', 'id' UNION ALL
  SELECT 'client_contacts', 'client_id' UNION ALL
  SELECT 'client_contacts', 'contact_name' UNION ALL
  SELECT 'client_contacts', 'role' UNION ALL
  SELECT 'client_contacts', 'email' UNION ALL
  SELECT 'client_contacts', 'phone' UNION ALL
  SELECT 'client_contacts', 'is_active' UNION ALL
  SELECT 'client_contacts', 'notify_dc_created_email' UNION ALL
  SELECT 'client_contacts', 'notify_dc_created_sms' UNION ALL
  SELECT 'client_contacts', 'notify_dc_acknowledged_sms' UNION ALL
  SELECT 'client_contacts', 'notify_dc_acknowledged_email' UNION ALL
  SELECT 'client_contacts', 'notify_mis_email' UNION ALL
  SELECT 'client_contacts', 'notify_mis_sms' UNION ALL
  SELECT 'client_contacts', 'notify_operational_email' UNION ALL
  SELECT 'client_contacts', 'notify_operational_sms' UNION ALL
  SELECT 'client_contacts', 'notify_component_dispatch_sms' UNION ALL
  SELECT 'client_contacts', 'notify_component_received_sms' UNION ALL
  SELECT 'client_contacts', 'notify_component_returned_sms' UNION ALL
  SELECT 'client_contacts', 'created_at' UNION ALL
  SELECT 'client_contacts', 'updated_at'
) AS required
LEFT JOIN information_schema.columns AS actual
  ON actual.table_schema = DATABASE()
 AND actual.table_name = required.table_name
 AND actual.column_name = required.column_name
WHERE actual.column_name IS NULL
ORDER BY item;

SELECT
  'MISSING_OR_MISMATCHED_INDEX' AS check_type,
  CONCAT(required.table_name, '.', required.index_name,
         ' expected columns: ', required.columns_csv) AS item
FROM (
  SELECT 'sms_settings' AS table_name, 'PRIMARY' AS index_name, 'id' AS columns_csv, 1 AS is_unique UNION ALL
  SELECT 'sms_templates', 'PRIMARY', 'id', 1 UNION ALL
  SELECT 'sms_templates', 'uq_sms_templates_event_key', 'event_key', 1 UNION ALL
  SELECT 'sms_templates', 'idx_sms_templates_active', 'is_active', 0 UNION ALL
  SELECT 'sms_log', 'PRIMARY', 'id', 1 UNION ALL
  SELECT 'sms_log', 'idx_sms_log_created_at', 'created_at', 0 UNION ALL
  SELECT 'sms_log', 'idx_sms_log_status', 'status', 0 UNION ALL
  SELECT 'sms_log', 'idx_sms_log_phone', 'phone_number', 0 UNION ALL
  SELECT 'sms_log', 'idx_sms_log_event_created', 'event_key,created_at', 0 UNION ALL
  SELECT 'sms_log', 'uq_sms_event_reference_recipient', 'event_key,reference_type,reference_id,recipient_key', 1 UNION ALL
  SELECT 'client_contacts', 'PRIMARY', 'id', 1 UNION ALL
  SELECT 'client_contacts', 'idx_client_contacts_client_active', 'client_id,is_active', 0 UNION ALL
  SELECT 'client_contacts', 'idx_client_contacts_email', 'email', 0 UNION ALL
  SELECT 'client_contacts', 'idx_client_contacts_phone', 'phone', 0
) AS required
LEFT JOIN (
  SELECT
    table_name,
    index_name,
    GROUP_CONCAT(column_name ORDER BY seq_in_index SEPARATOR ',') AS columns_csv,
    MAX(non_unique) AS non_unique
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
  GROUP BY table_name, index_name
) AS actual
  ON actual.table_name = required.table_name
 AND actual.index_name = required.index_name
WHERE actual.index_name IS NULL
   OR actual.columns_csv <> required.columns_csv
   OR (required.is_unique = 1 AND actual.non_unique <> 0)
ORDER BY item;

SELECT id, mode, modem_port, modem_baud_rate, updated_at
FROM sms_settings
WHERE id = 1;
