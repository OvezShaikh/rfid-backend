const db = require('../config/db');

const normalizeIndianMobile = (input) => {
  const value = String(input || '').trim().replace(/[\s()-]/g, '');
  const normalized = value.startsWith('+91') ? value.slice(3) : value.startsWith('91') && value.length === 12 ? value.slice(2) : value;
  if (!/^[6-9]\d{9}$/.test(normalized)) {
    const error = new Error('Enter a valid 10-digit Indian mobile number (or +91 followed by 10 digits).');
    error.statusCode = 400;
    throw error;
  }
  return `+91${normalized}`;
};

const getSettings = async () => {
  const [rows] = await db.query(
    'SELECT mode, modem_port, modem_baud_rate, updated_at FROM sms_settings WHERE id = 1'
  );
  if (!rows.length) {
    const error = new Error('SMS settings are not initialized. Apply the reviewed SMS database migration first.');
    error.statusCode = 503;
    throw error;
  }
  return rows[0];
};

const sendSms = async ({ phoneNumber, message, userId }) => {
  const recipient = normalizeIndianMobile(phoneNumber);
  const body = String(message || '').trim();
  if (!body) {
    const error = new Error('SMS message cannot be empty.');
    error.statusCode = 400;
    throw error;
  }
  if (body.length > 1600) {
    const error = new Error('SMS message is too long (maximum 1600 characters).');
    error.statusCode = 400;
    throw error;
  }

  const settings = await getSettings();
  // Deliberately fail closed: no modem driver or real transmission is enabled yet.
  // Even if the database mode is changed manually, this version never sends a real SMS.
  if (settings.mode !== 'mock') {
    const error = new Error('Modem sending is not enabled in this software version. Keep SMS mode set to mock until the USB modem model and AT-command support are verified.');
    error.statusCode = 409;
    throw error;
  }

  const [result] = await db.query(
    `INSERT INTO sms_log (phone_number, message_text, status, created_by)
     VALUES (?, ?, 'simulated', ?)`,
    [recipient, body, userId || null]
  );

  return {
    id: result.insertId,
    phone_number: recipient,
    status: 'simulated',
    message: 'Mock test recorded only. No SMS was sent to the mobile network.'
  };
};

module.exports = { getSettings, normalizeIndianMobile, sendSms };
