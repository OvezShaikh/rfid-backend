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
  { key: 'dc_created', label: 'Delivery challan created', description: 'Sent to the driver after a delivery challan is successfully created.', variables: ['dc_number', 'vehicle_no', 'driver_name', 'driver_mob', 'from_location', 'to_location'], recipient: 'Driver mobile number saved on the delivery challan' },
  { key: 'dc_acknowledged', label: 'Delivery challan acknowledged', description: 'Sent to the driver after the destination acknowledges the delivery challan.', variables: ['dc_number', 'vehicle_no', 'driver_name', 'driver_mob', 'from_location', 'to_location', 'acknowledged_by'], recipient: 'Driver mobile number saved on the delivery challan' }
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
  const [insert] = await db.query(
    'INSERT INTO sms_log (phone_number, message_text, event_key, reference_type, reference_id, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [recipient, body, eventKey, referenceType, referenceId, 'pending', userId || null]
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
  if (!EVENT_CATALOG.some((event) => event.key === eventKey)) return { skipped: true, reason: 'unsupported SMS event' };
  const [templates] = await db.query('SELECT id, body_text FROM sms_templates WHERE event_key = ? AND is_active = 1 LIMIT 1', [eventKey]);
  if (!templates.length) return { skipped: true, reason: 'no active SMS template' };
  if (!context.driver_mob) return { skipped: true, reason: 'driver mobile number is missing' };
  const message = addBrandSignature(renderTemplate(templates[0].body_text, context));
  try {
    const result = await sendSms({ phoneNumber: context.driver_mob, message, eventKey, referenceType: 'delivery_challan', referenceId: context.challan_id || null });
    return { ...result, template_id: templates[0].id };
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return { skipped: true, reason: 'event notification already recorded' };
    throw error;
  }
};

module.exports = { EVENT_CATALOG, getSettings, getModemStatus, normalizeIndianMobile, renderTemplate, sendSms, notifyEvent };
