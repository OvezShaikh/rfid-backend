# UnoTrace SMS foundation rollout

## Current release behaviour

- The SMS API is protected by the existing JWT middleware and Admin/Super Admin role IDs (1 and 2).
- The only enabled provider is **mock**. A mock send creates a `simulated` row in `sms_log`; it does not contact a mobile network.
- Modem mode is deliberately rejected by the backend. No serial-port library, modem driver, SIM PIN, or real-send implementation is included.
- The modem COM port and baud rate fields are only saved as setup notes until the exact USB modem model is inspected.

## Database migration

The initial migration is `20261224_create_sms_notifications.sql`. The follow-up SMS-only migration is `20261225_enhance_sms_automation.sql`.

**Do not run it automatically as part of deployment.** Before applying it:
1. Confirm the exact MySQL host and database name used by the RFID backend.
2. Take and verify a fresh database backup using the established Unostar backup procedure.
3. Review the SQL file and confirm that the three new tables do not conflict with any manually-created objects.
4. Obtain explicit approval for the database change.
5. Apply the SQL to the confirmed database, then verify the existence of `sms_settings`, `sms_templates`, and `sms_log`.

The initial migration creates the three SMS tables and inserts the singleton default setting row in mock mode. The follow-up migration adds event/reference metadata and indexes only to `sms_log`. Apply each migration once, in order, after review and explicit approval. Neither migration alters existing RFID or email tables.

## Automated event scope\n\n- `dc_created`: after a delivery challan is committed, uses the active SMS template and the driver mobile number saved on that challan.\n- `dc_acknowledged`: after a destination acknowledgement is committed, uses the active SMS template and the same challan driver mobile number.\n- Automated records remain `simulated` while mock mode is enforced. If the driver mobile is missing or no active template exists, the event is skipped. A unique SMS event/reference index prevents the same DC event from being recorded twice.\n- The standard SMS channel is text-only. Automated messages append the `Unostar Value Chain` text signature; an image logo cannot be embedded in a standard SMS.\n- Stock scan dispatch/receipt events are not included because the inspected scan flows do not reliably carry a driver mobile recipient.\n\n## Modem activation is a separate phase

Before enabling real SMS, identify the modem make/model and firmware, verify Windows COM port enumeration and supported SMS AT commands, and test with a controlled SIM/recipient. Add and review a dedicated modem provider, delivery timeout handling, retry policy and rate limits. Also verify applicable Indian commercial messaging, consent and DLT requirements before using SMS for business notifications.
