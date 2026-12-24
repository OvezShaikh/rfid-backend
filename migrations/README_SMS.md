# UnoTrace SMS live modem integration

## Live sending behaviour
- SMS sends use the Windows server's USB GSM modem through its COM port and standard AT commands.
- The backend uses Windows PowerShell and .NET SerialPort; no additional npm package is required.
- Configure the COM port and baud rate in SMS Center, save settings, then check modem status.
- A modem must respond to AT commands, have a ready SIM and be registered on its mobile network before sending.
- The modem's +CMGS acknowledgement is recorded as sent. This confirms modem/network acceptance, not handset delivery; carrier delivery reports are not currently collected.
- Failed attempts are recorded as failed. The system does not automatically retry a send, avoiding accidental duplicate SMS.
- The existing 'simulated' enum value is retained only for historical records. New requests never create simulated sends.

## Database migrations
The initial migration is `20261224_create_sms_notifications.sql`. The SMS event metadata migration is `20261225_enhance_sms_automation.sql`. The live-mode migration is `20261226_enable_live_sms_mode.sql`. The customer contact directory migration is `20261227_create_client_contacts.sql`. The per-recipient SMS deduplication migration is `20261228_sms_recipient_deduplication.sql`.
Apply reviewed migrations in date order, only once, after taking a backup of the intended database. Migrations are manual; deployment workflows do not execute them. The 20261227 migration creates only the new `client_contacts` table; it does not alter existing client email/phone columns or existing email/RFID tables. All notification preferences default OFF. The 20261228 migration adds a recipient key to `sms_log`, retains existing rows, replaces the old one-recipient-per-event unique index with a per-recipient unique index, and enables one event to reach multiple distinct opted-in contacts. It requires the 20261225 event metadata migration. No migration has been executed as part of this feature-branch work.

## Automated events
- `dc_created`: after a delivery challan is committed, sends the active SMS template to the driver and any active customer contacts subscribed at the destination location. Existing `dc_created` email recipients are retained and opted-in destination contacts are appended.
- `dc_acknowledged`: after destination acknowledgement is committed, sends the active SMS template to the driver and any active customer contacts subscribed at the dispatch/origin location.
- `dc_received`: after acknowledgement is committed, uses the existing DC Received email template and sends to dispatch/origin location email groups plus opted-in customer contacts.
- A missing driver mobile does not block opted-in customer SMS. If no eligible recipient or active template exists, the event is skipped.
- A unique event/reference/recipient index prevents duplicate sends to the same number for the same challan event.
- Stock scan dispatch/receipt events remain outside this release because their current transaction flows do not reliably carry a driver mobile recipient.

## Modem compatibility and operational requirements
The generic AT-command implementation must be validated against the exact modem make/model and firmware before production use. Some devices expose multiple COM ports; use the modem's AT-command port, not its diagnostic or data port. Baud rate, flow control and supported AT commands vary by model.
Use an approved recipient for the first live SMS and confirm carrier/SIM permissions, balance, SMS service and applicable Indian TRAI/DLT/consent requirements before enabling business notifications. Standard SMS is text-only; the Unostar signature is plain text and cannot include an image logo.


## Customer contact routing
- The existing Client Directory remains Super Admin-only. Multiple contacts are stored in a new additive `client_contacts` table; legacy `clients.email` and `clients.phone` are retained unchanged.
- Customer DC-created email/SMS subscriptions are resolved against the destination location. DC-acknowledged email/SMS subscriptions are resolved against the dispatch/origin location.
- Location-specific MIS email subscriptions use `notify_mis_email`. Dock TAT email subscriptions use only contacts explicitly marked `notify_operational_email`.
- Existing email group recipients, legacy recipients, templates, SMTP transport, attachments, logo and email log pipeline are retained. Opted-in contacts are appended and de-duplicated; no contact is notified unless its relevant preference is enabled.
- Driver SMS remains in place. Customer SMS is sent only to active contacts with the matching SMS preference enabled. Duplicate protection is per event, challan and normalized recipient number.
- Contacts with subscriptions block deletion of their parent client until the contacts are deliberately removed. This application-level guard prevents accidental loss of the new contact records.
- MIS SMS is not supported/enabled. Customer contacts are not automatically enrolled in any notification.
