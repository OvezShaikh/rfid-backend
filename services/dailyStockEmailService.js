const ExcelJS = require('exceljs');
const db = require('../config/db');
const { transporter } = require('./mailer');

const TZ = 'Asia/Kolkata';

async function getScheduleConfig() {
  const [rows] = await db.query("SELECT setting_value FROM settings WHERE setting_key = 'daily_stock_email_config' LIMIT 1");
  if (!rows.length) return { enabled: false, time: '00:00', timezone: TZ };
  try {
    const saved = JSON.parse(rows[0].setting_value);
    return { enabled: saved.enabled === true, time: '00:00', timezone: TZ };
  } catch (_) {
    return { enabled: false, time: '00:00', timezone: TZ };
  }
}

async function saveScheduleConfig(enabled) {
  const value = JSON.stringify({ enabled: enabled === true, time: '00:00', timezone: TZ });
  await db.query("INSERT INTO settings (setting_key, setting_value) VALUES ('daily_stock_email_config', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)", [value]);
  return getScheduleConfig();
}

async function buildLocationStockWorkbook(location) {
  const [components] = await db.query(
    'SELECT type AS component_type, COUNT(asset_id) AS quantity FROM components WHERE current_location_id = ? GROUP BY type ORDER BY type',
    [location.id]
  );
  const [sets] = await db.query(
    "SELECT c.vehicle_type, COUNT(DISTINCT c.set_id) AS sets FROM containers c WHERE c.status = 'dispatched' AND c.current_location_id = ? GROUP BY c.vehicle_type",
    [location.id]
  );
  const [vehicleConfigs] = await db.query('SELECT vehicle_type, required_inserts FROM vehicle_configs');
  const insertConfig = new Map(vehicleConfigs.map(row => [String(row.vehicle_type).trim().toLowerCase(), Number(row.required_inserts || 0)]));
  const padsPerVehicle = { motorcycle: 2, scooter: 3 };
  const layerPads = sets.reduce((total, row) => total + Number(row.sets || 0) * (padsPerVehicle[String(row.vehicle_type || '').trim().toLowerCase()] || 0), 0);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UnoTrace';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Current Stock');
  sheet.columns = [{ key: 'component', width: 32 }, { key: 'quantity', width: 24 }];
  sheet.addRow({ component: 'UNOSTAR VALUE CHAIN - UNOTRACE', quantity: '' });
  sheet.mergeCells('A1:B1');
  sheet.addRow({ component: 'Location', quantity: location.location_name });
  sheet.addRow({ component: 'Report generated (IST)', quantity: new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ }).format(new Date()) });
  sheet.addRow([]);
  sheet.addRow({ component: 'Component', quantity: 'Available Quantity' });
  components.forEach(row => sheet.addRow({ component: row.component_type, quantity: Number(row.quantity || 0) }));
  sheet.addRow({ component: 'Layer Pads (calculated)', quantity: layerPads });
  sheet.addRow([]);
  sheet.addRow({ component: 'Outstanding Sets', quantity: 'Quantity' });
  sets.forEach(row => sheet.addRow({ component: row.vehicle_type, quantity: Number(row.sets || 0) }));
  sheet.addRow([]);
  sheet.addRow({ component: 'Insert requirement by vehicle configuration', quantity: '' });
  sets.forEach(row => {
    const vehicle = String(row.vehicle_type || '').trim().toLowerCase();
    sheet.addRow({ component: `${row.vehicle_type} inserts`, quantity: Number(row.sets || 0) * (insertConfig.get(vehicle) || 0) });
  });
  sheet.getRow(1).font = { bold: true, size: 14, color: { argb: 'FFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '17365D' } };
  sheet.getRow(5).font = { bold: true, color: { argb: 'FFFFFF' } };
  sheet.getRow(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '17365D' } };
  sheet.views = [{ state: 'frozen', ySplit: 4 }];
  return workbook.xlsx.writeBuffer();
}

async function runDailyStockReport() {
  const [locations] = await db.query(
    'SELECT DISTINCT l.id, l.location_name FROM locations l INNER JOIN email_groups g ON g.location_id = l.id AND g.is_active = 1 ORDER BY l.location_name'
  );
  const results = [];
  for (const location of locations) {
    const [members] = await db.query(
      'SELECT DISTINCT LOWER(TRIM(m.email)) AS email FROM email_groups g INNER JOIN email_group_members m ON m.group_id = g.id WHERE g.is_active = 1 AND g.location_id = ? AND m.email IS NOT NULL AND TRIM(m.email) <> ""',
      [location.id]
    );
    const recipients = [...new Set(members.map(row => row.email).filter(Boolean))];
    if (!recipients.length) {
      results.push({ location_id: location.id, location_name: location.location_name, skipped: true, reason: 'No active location recipients' });
      continue;
    }
    const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const filename = `UnoTrace-Stock-${String(location.location_name).replace(/[^a-z0-9_-]/gi, '-')}-${stamp}.xlsx`;
    const buffer = await buildLocationStockWorkbook(location);
    const subject = `Daily Stock Report - ${location.location_name} - ${stamp}`;
    const safeLocation = String(location.location_name).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = `<div style="font-family:Arial,sans-serif;color:#243247"><h2>UnoTrace Daily Stock Report</h2><p>Dear Customer,</p><p>Please find attached the latest stock position for <strong>${safeLocation}</strong>.</p><p>Regards,<br/>Unostar Value Chain</p></div>`;
    const [log] = await db.query(
      "INSERT INTO email_log (event_key, template_id, recipients, subject, status, context) VALUES ('daily_stock_report', NULL, ?, ?, 'pending', ?)",
      [recipients.join(','), subject, JSON.stringify({ location_id: location.id, location_name: location.location_name, attachment: filename })]
    );
    try {
      const info = await transporter.sendMail({
        from: `"${process.env.SMTP_FROM_NAME || 'Unostar Value Chain'}" <${process.env.SMTP_FROM_EMAIL || 'info@unostar.in'}>`,
        to: recipients.join(', '),
        subject,
        text: `Please find attached the latest stock position for ${location.location_name}.`,
        html,
        attachments: [{ filename, content: buffer, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }],
      });
      await db.query("UPDATE email_log SET status='sent', message_id=?, sent_at=NOW() WHERE id=?", [info.messageId || null, log.insertId]);
      results.push({ location_id: location.id, location_name: location.location_name, sent: true, recipients: recipients.length });
    } catch (error) {
      await db.query("UPDATE email_log SET status='failed', error_message=? WHERE id=?", [error.message, log.insertId]);
      results.push({ location_id: location.id, location_name: location.location_name, sent: false, error: error.message });
    }
  }
  return { locations_processed: locations.length, sent: results.filter(row => row.sent).length, skipped: results.filter(row => row.skipped).length, failed: results.filter(row => row.sent === false).length, results };
}

module.exports = { getScheduleConfig, saveScheduleConfig, buildLocationStockWorkbook, runDailyStockReport };
