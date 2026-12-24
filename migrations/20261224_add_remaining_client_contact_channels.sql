-- Add the remaining Email/SMS preferences to the existing customer contact table.
-- Additive only: preserves every existing contact and existing preference value.
-- All new notification preferences default OFF.
ALTER TABLE client_contacts
  ADD COLUMN notify_dc_acknowledged_email TINYINT(1) NOT NULL DEFAULT 0 AFTER notify_dc_acknowledged_sms,
  ADD COLUMN notify_mis_sms TINYINT(1) NOT NULL DEFAULT 0 AFTER notify_mis_email,
  ADD COLUMN notify_operational_sms TINYINT(1) NOT NULL DEFAULT 0 AFTER notify_operational_email;
