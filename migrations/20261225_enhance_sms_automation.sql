-- Additive SMS-only enhancement. Does not modify email, RFID, or existing business tables.
-- Review and back up the target database before applying manually. Apply exactly once.
ALTER TABLE sms_log
  ADD COLUMN event_key VARCHAR(80) NULL AFTER message_text,
  ADD COLUMN reference_type VARCHAR(40) NULL AFTER event_key,
  ADD COLUMN reference_id BIGINT NULL AFTER reference_type;

CREATE INDEX idx_sms_log_event_created ON sms_log (event_key, created_at);
CREATE UNIQUE INDEX uq_sms_event_reference ON sms_log (event_key, reference_type, reference_id);
