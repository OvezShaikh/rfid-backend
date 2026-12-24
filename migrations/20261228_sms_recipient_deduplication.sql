-- Enables per-recipient SMS deduplication so one challan event can notify
-- the driver and multiple explicitly subscribed customer contacts.
-- Requires 20261225_enhance_sms_automation.sql to have been applied first.
-- Existing SMS rows and history are retained.
ALTER TABLE sms_log
  ADD COLUMN recipient_key VARCHAR(32) NOT NULL DEFAULT '' AFTER reference_id;

UPDATE sms_log
SET recipient_key = phone_number
WHERE recipient_key = '';

DROP INDEX uq_sms_event_reference ON sms_log;

CREATE UNIQUE INDEX uq_sms_event_reference_recipient
  ON sms_log (event_key, reference_type, reference_id, recipient_key);
