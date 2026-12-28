# UnoTrace SMS live modem integration

## Live sending behaviour
- SMS sends use the Windows server's USB GSM modem through its COM port and standard AT commands.
- The backend uses Windows PowerShell and .NET SerialPort; no additional npm package is required.
- Configure the COM port and baud rate in SMS Center, save settings, then check modem status.
- A modem must respond to AT commands, have a ready SIM and be registered on its mobile network before sending.
- The modem's +CMGS acknowledgement is recorded as sent. This confirms modem/network acceptance, not handset delivery; carrier delivery reports are not currently collected.
- Failed attempts are recorded as failed. The system does not automatically retry a send, avoiding accidental duplicate SMS.
- The existing 'simulated' enum value is retained only for historical records. New requests never create simulated sends. If the settings mode is not `modem` or the COM port is blank, automated notifications are skipped without creating delivery-log rows and manual sends are rejected.

## Database migrations
The migration set is applied manually; deployment workflows do not execute SQL. The required schema includes the initial SMS tables (`20261224_create_sms_notifications.sql`), event metadata (`20261225_enhance_sms_automation.sql`), the customer contact directory (`20261227_create_client_contacts.sql`), the remaining contact channel preferences (`20261228_add_remaining_client_contact_channels.sql`), per-recipient SMS deduplication (`20261228_sms_recipient_deduplication.sql`), and handheld component movement preferences (`20261229_add_component_movement_sms_preferences.sql`). The template seed and footer migrations are `20261230_seed_handheld_component_sms_templates.sql` and `20261231_fix_sms_footer_encoding.sql`.
Take a backup before any schema migration. Do not blindly rerun ALTER TABLE or index migrations: several are intentionally one-time operations. Before rollout, run `verify_sms_schema_read_only.sql` against the exact database used by the backend. It is read-only and reports missing or mismatched required columns/indexes; empty first and second result sets mean the required schema objects were found. The final result set displays the current SMS settings. This verifies schema presence, not which migration file was executed.
The contact migrations are additive: existing `clients.email` and `clients.phone` fields and existing email/RFID tables are retained. New notification preferences default OFF. The recipient-deduplication migration retains existing SMS rows, adds `recipient_key`, and replaces the old event-level unique index with a per-recipient unique index. It requires the event metadata migration. The live-mode migration (`20261226_enable_live_sms_mode.sql`) converts the settings mode to modem-only; it does not configure a COM port or send an SMS.

## Automated events
- `dc_created`: after a delivery challan is committed, sends the active SMS template to the driver and any active customer contacts subscribed at the destination location. Existing `dc_created` email recipients are retained and opted-in destination contacts are appended.
- `dc_acknowledged`: after destination acknowledgement is committed, sends the active SMS template to the driver and any active customer contacts subscribed at the dispatch/origin location.
- A missing driver mobile does not block opted-in customer SMS. If no eligible recipient or active template exists, the event is skipped.
- A unique event/reference/recipient index prevents duplicate sends to the same number for the same challan event.
- `component_dispatch`, `component_received` and `component_returned`: after successful handheld RFID movement transactions, notify opted-in active customer contacts at both movement locations.

## Modem compatibility and operational requirements
The generic AT-command implementation must be validated against the exact modem make/model and firmware before production use. Some devices expose multiple COM ports; use the modem's AT-command port, not its diagnostic or data port. Baud rate, flow control and supported AT commands vary by model.
Use an approved recipient for the first live SMS and confirm carrier/SIM permissions, balance, SMS service and applicable Indian TRAI/DLT/consent requirements before enabling business notifications. Standard SMS is text-only; the Unostar signature is plain text and cannot include an image logo.


## Customer contact routing
- The existing Client Directory remains Super Admin-only. Multiple contacts are stored in a new additive `client_contacts` table; legacy `clients.email` and `clients.phone` are retained unchanged.
- Customer DC-created email/SMS subscriptions are resolved against the destination location. DC-acknowledged customer SMS subscriptions are resolved against the dispatch/origin location.
- Location-specific MIS email subscriptions use `notify_mis_email`. Dock TAT email subscriptions use only contacts explicitly marked `notify_operational_email`.
- Existing email group recipients, legacy recipients, templates, SMTP transport, attachments, logo and email log pipeline are retained. Opted-in contacts are appended only to existing DC-created, location MIS and Dock TAT email events; no new email event is activated. No contact is notified unless its relevant preference is enabled.
- Driver SMS remains in place. Customer SMS is sent only to active contacts with the matching SMS preference enabled. Duplicate protection is per event, challan and normalized recipient number.
- Contacts with subscriptions block deletion of their parent client until the contacts are deliberately removed. This application-level guard prevents accidental loss of the new contact records.
- MIS SMS is not supported/enabled. Customer contacts are not automatically enrolled in any notification.
