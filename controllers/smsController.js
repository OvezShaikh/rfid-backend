const db = require('../config/db');
const smsService = require('../services/smsService');

const asyncHandler = (handler) => (req, res) =>
  Promise.resolve(handler(req, res)).catch((error) => {
    console.error('[SMS]', error.message);
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'SMS request failed. Check backend logs.' });
  });

exports.getEvents = (req, res) => res.json(smsService.EVENT_CATALOG);
exports.getSettings = asyncHandler(async (req, res) => {
  const settings = await smsService.getSettings();
  res.json({ ...settings, realSendingEnabled: false });
});
exports.updateSettings = asyncHandler(async (req, res) => {
  const { mode, modem_port, modem_baud_rate } = req.body || {};
  if (mode !== undefined && mode !== 'mock') return res.status(400).json({ error: 'Only mock mode is available until the modem is identified and verified.' });
  if (modem_port !== undefined && modem_port !== null && !/^COM\d{1,3}$/i.test(String(modem_port).trim())) return res.status(400).json({ error: 'Modem port must look like COM3 or COM12.' });
  const baud = modem_baud_rate === undefined ? 9600 : Number(modem_baud_rate);
  if (!Number.isInteger(baud) || baud < 1200 || baud > 115200) return res.status(400).json({ error: 'Baud rate must be between 1200 and 115200.' });
  await db.query(\`UPDATE sms_settings SET mode = 'mock', modem_port = ?, modem_baud_rate = ?, updated_by = ? WHERE id = 1\`, [modem_port ? String(modem_port).trim().toUpperCase() : null, baud, req.user?.id || null]);
  res.json({ message: 'SMS settings saved. Mock mode remains enforced; no real SMS can be sent.' });
});
exports.listTemplates = asyncHandler(async (req, res) => {
  const [rows] = await db.query('SELECT id, event_key, name, body_text, is_active, created_at, updated_at FROM sms_templates ORDER BY name');
  res.json(rows);
});
exports.createTemplate = asyncHandler(async (req, res) => {
  const { event_key, name, body_text } = req.body || {};
  if (!smsService.EVENT_CATALOG.some((event) => event.key === event_key)) return res.status(400).json({ error: 'Choose a supported event from the event dropdown.' });
  if (!String(name || '').trim() || String(name).trim().length > 120) return res.status(400).json({ error: 'Template name is required (maximum 120 characters).' });
  if (!String(body_text || '').trim() || String(body_text).trim().length > 1600) return res.status(400).json({ error: 'Template message is required (maximum 1600 characters).' });
  const [result] = await db.query('INSERT INTO sms_templates (event_key, name, body_text) VALUES (?, ?, ?)', [event_key, String(name).trim(), String(body_text).trim()]);
  res.status(201).json({ id: result.insertId, message: 'SMS template created.' });
});
exports.updateTemplate = asyncHandler(async (req, res) => {
  const { name, body_text, is_active } = req.body || {};
  if (!String(name || '').trim() || String(name).trim().length > 120) return res.status(400).json({ error: 'Template name is required (maximum 120 characters).' });
  if (!String(body_text || '').trim() || String(body_text).trim().length > 1600) return res.status(400).json({ error: 'Template message is required (maximum 1600 characters).' });
  if (is_active !== undefined && ![0, 1, true, false].includes(is_active)) return res.status(400).json({ error: 'is_active must be true or false.' });
  const [result] = await db.query('UPDATE sms_templates SET name = ?, body_text = ?, is_active = COALESCE(?, is_active) WHERE id = ?', [String(name).trim(), String(body_text).trim(), is_active === undefined ? null : Number(Boolean(is_active)), req.params.id]);
  if (!result.affectedRows) return res.status(404).json({ error: 'SMS template not found.' });
  res.json({ message: 'SMS template updated.' });
});
exports.deleteTemplate = asyncHandler(async (req, res) => {
  const [result] = await db.query('DELETE FROM sms_templates WHERE id = ?', [req.params.id]);
  if (!result.affectedRows) return res.status(404).json({ error: 'SMS template not found.' });
  res.json({ message: 'SMS template deleted.' });
});
exports.send = asyncHandler(async (req, res) => {
  const result = await smsService.sendSms({ phoneNumber: req.body?.phone_number, message: req.body?.message, userId: req.user?.id });
  res.status(201).json(result);
});
exports.listLogs = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
  const [rows] = await db.query(\`SELECT id, phone_number, message_text, event_key, status, provider_message_id, error_message, created_by, created_at, sent_at FROM sms_log ORDER BY id DESC LIMIT ?\`, [limit]);
  res.json(rows);
});
exports.listDeliveryLog = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
  const [emails] = await db.query(\`SELECT id, event_key, recipients AS recipient, subject AS summary, status, error_message, created_at, sent_at FROM email_log ORDER BY id DESC LIMIT ?\`, [limit]);
  const [sms] = await db.query(\`SELECT id, event_key, phone_number AS recipient, message_text AS summary, status, error_message, created_at, sent_at FROM sms_log ORDER BY id DESC LIMIT ?\`, [limit]);
  const rows = [
    ...emails.map((row) => ({ ...row, channel: 'Email', log_id: \`email-\${row.id}\` })),
    ...sms.map((row) => ({ ...row, channel: 'SMS', log_id: \`sms-\${row.id}\` }))
  ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, limit);
  res.json(rows);
});
