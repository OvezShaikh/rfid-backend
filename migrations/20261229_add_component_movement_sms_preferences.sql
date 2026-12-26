-- Add three independent SMS preferences for handheld RFID component movements.
-- Additive only; existing customer contacts and notification settings are preserved.
-- All new preferences default OFF to prevent unexpected SMS.
ALTER TABLE client_contacts
  ADD COLUMN notify_component_dispatch_sms TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN notify_component_received_sms TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN notify_component_returned_sms TINYINT(1) NOT NULL DEFAULT 0;
