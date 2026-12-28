const db = require('../config/db');
const { execFile } = require('child_process');
const { promisify } = require('util');
const path = require('path');
const execFileAsync = promisify(execFile);
let modemQueue = Promise.resolve();
const withModemLock = (operation) => {
  const current = modemQueue.then(operation, operation);
  modemQueue = current.catch(() => {});
  return current;
};

const EVENT_CATALOG = [
  { key: 'dc_created', label: 'Delivery challan created', description: 'Sent after a delivery challan is created to subscribed destination contacts.', variables: ['dc_number', 'set_ids', 'component_summary', 'component_count', 'from_location', 'to_location', 'acknowledgement_url'], recipient: 'Active customer contacts subscribed at the destination location' },
  { key: 'dc_acknowledged', label: 'Delivery challan acknowledged', description: 'Sent after destination acknowledgement to subscribed dispatch contacts.', variables: ['dc_number', 'set_ids', 'component_summary', 'component_count', 'from_location', 'to_location', 'acknowledged_by'], recipient: 'Active customer contacts subscribed at the dispatch/origin location' },
  { key: 'component_dispatch', label: 'Components dispatched', description: 'Sent after a successful handheld RFID dispatch transaction to opted-in customer contacts at both origin and destination locations.', variables: ['dc_number', 'set_ids', 'component_summary', 'component_count', 'from_location', 'to_location'], recipient: 'Active customer contacts subscribed to component dispatch SMS at both movement locations' },
  { key: 'component_received', label: 'Components received', description: 'Sent after a successful handheld RFID receipt transaction to opted-in customer contacts at both movement locations.', variables: ['set_ids', 'component_summary', 'component_count', 'from_location', 'to_location'], recipient: 'Active customer contacts subscribed to component received SMS at both movement locations' },
  { key: 'component_returned', label: 'Components returned', description: 'Sent after a successful handheld RFID return transaction to opted-in customer contacts at both movement locations.', variables: ['set_ids', 'component_summary', 'component_count', 'from_location', 'to_location'], recipient: 'Active customer contacts subscribed to component returned SMS at both movement locations' }
];

const normalizeIndianMobile = (input) => {
  const value = String(input || '').trim().replace(/[\s()-]/g, '');
  const normalized = value.startsWith('+91') ? value.slice(3) : value.startsWith('91') && value.length === 12 ? value.slice(2) : value;
  if (!/^[6-9]\d{9}$/.test(normalized)) {
    const error = new Error('Enter a valid 10-digit Indian mobile number (or +91 followed by 10 digits).');
    error.statusCode = 400;
    throw error;
  }
  return '+91' + normalized;
};

const getSettings = async () => {
  const [rows] = await db.query('SELECT mode, modem_port, modem_baud_rate, updated_at FROM sms_settings WHERE id = 1');
  if (!rows.length) {
    const error = new Error('SMS settings are not initialized. Apply the reviewed SMS database migration first.');
    error.statusCode = 503;
    throw error;
  }
  return rows[0];
};


const runModemCommand = async (action, settings, phoneNumber = '', message = '') => {
  if (settings.mode !== 'modem' || !settings.modem_port) {
    const error = new Error('Configure and save the GSM modem COM port before sending live SMS.');
    error.statusCode = 503;
    throw error;
  }
  const scriptPath = path.join(__dirname, '..', 'scripts', 'send-sms.ps1');
  return withModemLock(async () => {
  try {
    const { stdout } = await execFileAsync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath, '-Action', action, '-Port', settings.modem_port,
      '-BaudRate', String(settings.modem_baud_rate || 9600),
      '-PhoneNumber', phoneNumber, '-Message', message
    ], { windowsHide: true, timeout: action === 'send' ? 60000 : 20000, maxBuffer: 1024 * 1024 });
    const result = JSON.parse(stdout.trim());
    if (!result.success) throw new Error(result.error || 'The modem command failed.');
    return result;
  } catch (error) {
    const detail = error.stdout ? String(error.stdout).trim() : '';
    if (detail) {
      try { const parsed = JSON.parse(detail); if (parsed.error) error.message = parsed.error; } catch (_) { /* keep process error */ }
    }
    if (!error.statusCode) error.statusCode = 503;
    throw error;
  }
  });
};

const getModemStatus = async () => {
  const settings = await getSettings();
  if (settings.mode !== 'modem' || !settings.modem_port) {
    return { connected: false, configured: false, message: 'Save the modem COM port to check its connection.' };
  }
  try {
    const result = await runModemCommand('status', settings);
    return { ...result, configured: true, port: settings.modem_port, baudRate: settings.modem_baud_rate };
  } catch (error) {
    return { connected: false, configured: true, port: settings.modem_port, message: error.message };
  }
};

const renderTemplate = (template, variables = {}) =>
  String(template || '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
    const value = key.split('.').reduce((obj, part) => obj == null ? undefined : obj[part], variables);
    return value == null ? '' : String(value);
  });

const addBrandSignature = (message) => {
  const body = String(message || '').trim();
  return /unostar/i.test(body) ? body : body + '\n\n— Unostar Value Chain';
};

const sendSms = async ({ phoneNumber, message, userId, eventKey = null, referenceType = null, referenceId = null }) => {
  const recipient = normalizeIndianMobile(phoneNumber);
  const body = String(message || '').trim();
  if (!body) { const error = new Error('SMS message cannot be empty.'); error.statusCode = 400; throw error; }
  if (body.length > 1600) { const error = new Error('SMS message is too long (maximum 1600 characters).'); error.statusCode = 400; throw error; }

  const settings = await getSettings();
  if (settings.mode !== 'modem' || !settings.modem_port) {
    const error = new Error('Live SMS is unavailable. Connect and configure the GSM modem before sending. No SMS was sent.');
    error.statusCode = 503;
    throw error;
  }
  const [insert] = await db.query(
    'INSERT INTO sms_log (phone_number, message_text, event_key, reference_type, reference_id, recipient_key, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [recipient, body, eventKey, referenceType, referenceId, recipient, 'pending', userId || null]
  );

  try {
    const result = await runModemCommand('send', settings, recipient, body);
    await db.query('UPDATE sms_log SET status = ?, provider_message_id = ?, sent_at = NOW(), error_message = NULL WHERE id = ?', ['sent', result.messageReference || null, insert.insertId]);
    return { id: insert.insertId, phone_number: recipient, status: 'sent', provider_message_id: result.messageReference || null, message: 'SMS accepted by the GSM modem.' };
  } catch (error) {
    await db.query('UPDATE sms_log SET status = ?, error_message = ? WHERE id = ?', ['failed', String(error.message || 'SMS transmission failed').slice(0, 500), insert.insertId]);
    throw error;
  }
};

const notifyEvent = async (eventKey, context = {}) => {
  const event = EVENT_CATALOG.find((item) => item.key === eventKey);
  if (!event) return { skipped: true, reason: 'unsupported SMS event' };

  // Keep RFID/DC transactions independent of SMS schema and modem availability.
  // Until the GSM modem is configured, automated SMS is skipped without creating
  // simulated or failed delivery-log entries.
  let settings = null;
  try {
    settings = await getSettings();
  } catch (error) {
    console.warn('[SMS] automated notification skipped: SMS settings unavailable:', error.message);
    return { skipped: true, reason: 'SMS settings unavailable' };
  }
  if (settings.mode !== 'modem' || !settings.modem_port) {
    console.info(`[SMS] ${eventKey} skipped: GSM modem is not configured; no SMS was sent`);
    return { skipped: true, reason: 'GSM modem is not configured' };
  }

  const [templates] = await db.query(
    'SELECT id, body_text FROM sms_templates WHERE event_key = ? AND is_active = 1 LIMIT 1',
    [eventKey]
  );
  if (!templates.length) {
    console.info(`[SMS] ${eventKey} skipped: no active SMS template`);
    return { skipped: true, reason: 'no active SMS template' };
  }

  const preferenceByEvent = {
    dc_created: { field: 'notify_dc_created_sms', locationIds: [context.to_location_id || context.location_id] },
    dc_acknowledged: { field: 'notify_dc_acknowledged_sms', locationIds: [context.from_location_id || context.location_id] },
    component_dispatch: { field: 'notify_component_dispatch_sms', locationIds: context.location_ids || [context.from_location_id, context.to_location_id, context.location_id] },
    component_received: { field: 'notify_component_received_sms', locationIds: context.location_ids || [context.from_location_id, context.to_location_id, context.location_id] },
    component_returned: { field: 'notify_component_returned_sms', locationIds: context.location_ids || [context.from_location_id, context.to_location_id, context.location_id] }
  };
  const preference = preferenceByEvent[eventKey];
  const recipientLocationIds = [...new Set((preference?.locationIds || [])
    .filter((id) => id !== null && id !== undefined && String(id).trim() !== '')
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (!recipientLocationIds.length) {
    console.info(`[SMS] ${eventKey} skipped: no recipient location supplied`);
    return { skipped: true, reason: 'no recipient location supplied' };
  }

  let customerRows = [];
  try {
    [customerRows] = await db.query(
      `SELECT cc.id, cc.phone
       FROM client_contacts cc
       INNER JOIN clients c ON c.id = cc.client_id
       WHERE c.location_id IN (?) AND LOWER(COALESCE(c.status, 'active')) = 'active'
         AND cc.is_active = 1 AND cc.${preference.field} = 1
         AND cc.phone IS NOT NULL AND TRIM(cc.phone) <> ''`,
      [recipientLocationIds]
    );
  } catch (contactError) {
    console.warn(`[SMS] ${eventKey} opted-in customer contact lookup failed:`, contactError.message);
    return { skipped: true, reason: 'customer contact lookup unavailable' };
  }

  const seen = new Set();
  const recipients = [];
  for (const row of customerRows) {
    try {
      const normalized = normalizeIndianMobile(row.phone);
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      recipients.push({ phone: normalized, contactId: row.id });
    } catch (error) {
      console.warn('[SMS] invalid opted-in contact skipped:', error.message);
    }
  }
  if (!recipients.length) {
    console.info(`[SMS] ${eventKey} skipped: no active opted-in customer contacts at location(s) ${recipientLocationIds.join(', ')}`);
    return { skipped: true, reason: 'no opted-in customer mobile number' };
  }

  // Vehicle and driver fields are deliberately excluded from all automated SMS.
  const safeContext = { ...context };
  delete safeContext.vehicle_no;
  delete safeContext.vehicle_type;
  delete safeContext.driver_name;
  delete safeContext.driver_mob;

  const results = [];
  for (const recipient of recipients) {
    try {
      const renderedBody = renderTemplate(templates[0].body_text, safeContext);
      // Reuse the existing per-DC acknowledgement URL. The confirmation API independently
      // requires an authenticated Admin/Super Admin session (role IDs 1 and 2).
      const acknowledgementUrl = eventKey === 'dc_created'
        ? String(safeContext.acknowledgement_url || '').trim()
        : '';
      // Templates may already contain {{acknowledgement_url}}. Append the
      // existing URL only when it was not rendered into the message.
      const acknowledgementLine = acknowledgementUrl && !renderedBody.includes(acknowledgementUrl)
        ? '\nAcknowledge DC: ' + acknowledgementUrl
        : '';
      const message = addBrandSignature(renderedBody + acknowledgementLine);
      const result = await sendSms({
        phoneNumber: recipient.phone,
        message,
        eventKey,
        referenceType: context.referenceType || (eventKey === 'dc_created' ? 'delivery_challan' : 'handheld_scan'),
        referenceId: context.referenceId || context.challan_id || null,
      });
      results.push({ ...result, audience: 'customer', contact_id: recipient.contactId });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        results.push({ phone_number: recipient.phone, status: 'duplicate_skipped', contact_id: recipient.contactId });
      } else {
        results.push({ phone_number: recipient.phone, status: 'failed', error: error.message, contact_id: recipient.contactId });
        console.error('[SMS] recipient send failed:', error.message);
      }
    }
  }
  const counts = results.reduce((acc, item) => {
    const status = item.status || 'unknown';
    acc[status] = (acc[status] || 0) + 1;
    return acc;
  }, {});
  console.info(`[SMS] ${eventKey} → ${results.length} recipient(s): ${Object.entries(counts).map(([status, count]) => `${count} ${status}`).join(', ')}`);
  return { event_key: eventKey, template_id: templates[0].id, recipients: results };
};

module.exports = { EVENT_CATALOG, getSettings, getModemStatus, normalizeIndianMobile, renderTemplate, sendSms, notifyEvent };
