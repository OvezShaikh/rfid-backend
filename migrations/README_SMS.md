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
The initial migration is `20261224_create_sms_notifications.sql`. The SMS event metadata migration is `20261225_enhance_sms_automation.sql`. The live-mode migration is `20261226_enable_live_sms_mode.sql`.
All three migrations affect only the three SMS tables. Apply them in date order. The live-mode migration changes only `sms_settings.mode`; it does not delete SMS log history. They must be reviewed, backed up, approved and applied manually once to the intended database. Deployment workflows do not execute them.
The event metadata migration adds `event_key`, `reference_type`, and `reference_id` to `sms_log` plus indexes. The live-mode migration changes the SMS settings mode from the legacy mock value to modem-only. Neither migration modifies email or RFID tables.

## Automated events
- `dc_created`: after a delivery challan is committed, uses the active template and driver mobile saved on that challan.
- `dc_acknowledged`: after destination acknowledgement is committed, uses the active template and the same challan driver mobile.
- If the driver mobile is missing or no active template exists, the event is skipped.
- A unique event/reference index prevents duplicate records for the same challan event.
- Stock scan dispatch/receipt events remain outside this release because their current transaction flows do not reliably carry a driver mobile recipient.

## Modem compatibility and operational requirements
The generic AT-command implementation must be validated against the exact modem make/model and firmware before production use. Some devices expose multiple COM ports; use the modem's AT-command port, not its diagnostic or data port. Baud rate, flow control and supported AT commands vary by model.
Use an approved recipient for the first live SMS and confirm carrier/SIM permissions, balance, SMS service and applicable Indian TRAI/DLT/consent requirements before enabling business notifications. Standard SMS is text-only; the Unostar signature is plain text and cannot include an image logo.
