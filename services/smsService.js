const db = require('../config/db');

const EVENT_CATALOG = [
  { key: 'dc_created', label: 'Delivery challan created', description: 'Sent to the driver after a delivery challan is successfully created.', variables: ['dc_number', 'vehicle_no', 'driver_name', 'driver_mob', 'from_location', 'to_location'], recipient: 'Driver mobile number saved on the delivery challan' },
  { key: 'dc_acknowledged', label: 'Delivery challan acknowledged', description: 'Sent to the driver after the destination acknowledges the delivery challan.', variables: ['dc_number', 'vehicle_no', 'driver_name', 'driver_mob', 'from_location', 'to_location', 'acknowledged_by'], recipient: 'Driver mobile number saved on the delivery challan' }
];

const normalizeIndianMobile = (input) => {
  const value = String(input || '').trim().replace(/[\\s()-]/g, '');
  const normalized = value.startsWith('+91') ? value.slice(3) : value.startsWith('91') && value.length === 12 ? value.slice(2) : value;
  if (!/^[6-9]\\d{9}$/.test(normalized)) {
    const error = new Error('Enter a valid 10-digit Indian mobile number (or +91 followed by 10 digits).');
    error.statusCode = 400;
    throw error;
  }
  return `+91${normalized}`;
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

const renderTemplate = (template, variables = {}) =>
  String(template || '').replace(/\\{\\{\\s*([\\w.]+)\\s*\\}\\}/g, (_, key) => {
    const value = key.split('.').reduce((obj, part) => obj == null ? undefined : obj[part], variables);
    return value == null ? '' : String(value);
  });

const addBrandSignature = (message) => {
  const body = String(message || '').trim();
  return /unostar/i.test(body) ? body : `${body}\\n\\n— Unostar Value Chain`;
};

const sendSms = async ({ phoneNumber, message, userId, eventKey = null, referenceType = null, referenceId = null }) => {
  const recipient = normalizeIndianMobile(phoneNumber);
  const body = String(message || '').trim();
  if (!body) { const error = new Error('SMS message cannot be empty.'); error.statusCode = 400; throw error; }
  if (body.length > 1600) { const error = new Error('SMS message is too long (maximum 1600 characters).'); error.statusCode = 400; throw error; }

  const settings = await getSettings();
  if (settings.mode !== 'mock') {
    const error = new Error('Modem sending is not enabled. Keep SMS mode set to mock until the USB modem model and AT-command support are verified.');
    error.statusCode = 409;
    throw error;
  }

  const [result] = await db.query(
    `INSERT INTO sms_log (phone_number, message_text, event_key, reference_type, reference_id, status, created_by)
     VALUES (?, ?, ?, ?, ?, 'simulated', ?)`,
    [recipient, body, eventKey, referenceType, referenceId, userId || null]
  );
  return { id: result.insertId, phone_number: recipient, status: 'simulated', message: 'Mock test recorded only. No SMS was sent to the mobile network.' };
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

module.exports = { EVENT_CATALOG, getSettings, normalizeIndianMobile, renderTemplate, sendSms, notifyEvent };
