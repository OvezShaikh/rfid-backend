# UnoTrace SMS foundation rollout

## Current release behaviour

- The SMS API is protected by the existing JWT middleware and Admin/Super Admin role IDs (1 and 2).
- The only enabled provider is **mock**. A mock send creates a `simulated` row in `sms_log`; it does not contact a mobile network.
- Modem mode is deliberately rejected by the backend. No serial-port library, modem driver, SIM PIN, or real-send implementation is included.
- The modem COM port and baud rate fields are only saved as setup notes until the exact USB modem model is inspected.

## Database migration

The migration is `20261224_create_sms_notifications.sql`.

**Do not run it automatically as part of deployment.** Before applying it:
1. Confirm the exact MySQL host and database name used by the RFID backend.
2. Take and verify a fresh database backup using the established Unostar backup procedure.
3. Review the SQL file and confirm that the three new tables do not conflict with any manually-created objects.
4. Obtain explicit approval for the database change.
5. Apply the SQL to the confirmed database, then verify the existence of `sms_settings`, `sms_templates`, and `sms_log`.

The migration only creates the three SMS tables and inserts the singleton default setting row in mock mode. It does not alter existing RFID or email tables.

## Modem activation is a separate phase

Before enabling real SMS, identify the modem make/model and firmware, verify Windows COM port enumeration and supported SMS AT commands, and test with a controlled SIM/recipient. Add and review a dedicated modem provider, delivery timeout handling, retry policy and rate limits. Also verify applicable Indian commercial messaging, consent and DLT requirements before using SMS for business notifications.
