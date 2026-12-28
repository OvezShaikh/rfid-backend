-- Live SMS mode: retire mock as an operational setting without deleting historical SMS log rows.
-- Apply once after 20261224_create_sms_notifications.sql and 20261225_enhance_sms_automation.sql.
UPDATE sms_settings SET mode = 'modem' WHERE mode = 'mock';
ALTER TABLE sms_settings
  MODIFY COLUMN mode ENUM('modem') NOT NULL DEFAULT 'modem';
