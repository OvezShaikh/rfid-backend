const { buildStockReportWorkbook } = require('./stockReportWorkbook');
const db = require('../config/db');
const { transporter } = require('./mailer');

const TZ = 'Asia/Kolkata';
const SYSTEM_EMAIL_NOTICE = 'This is a system-generated email by UnoTrace';

async function getScheduleConfig() {
  const [rows] = await db.query("SELECT setting_value FROM settings WHERE setting_key = 'daily_stock_email_config' LIMIT 1");
  if (!rows.length) return { enabled: true, time: '00:00', timezone: TZ };
  try {
    const saved = JSON.parse(rows[0].setting_value);
    return { enabled: saved.enabled === true, time: '00:00', timezone: TZ };
  } catch (_) {
    return { enabled: true, time: '00:00', timezone: TZ };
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
  const insertRequirements = sets.map(row => {
    const vehicle = String(row.vehicle_type || '').trim().toLowerCase();
    return { vehicle_type: row.vehicle_type, quantity: Number(row.sets || 0) * (insertConfig.get(vehicle) || 0) };
  });

  return buildStockReportWorkbook({
    location,
    components,
    sets,
    layerPads,
    insertRequirements,
  });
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
    const now = new Date();
    const stamp = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const reportDate = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(now);
    const generatedAt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }).format(now);
    const filename = `UnoTrace-Stock-${String(location.location_name).replace(/[^a-z0-9_-]/gi, '-')}-${stamp}.xlsx`;

    // Fetch the same live figures used by the workbook so the email summary
    // cannot drift from the attached location-wise stock snapshot.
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
    const totalComponents = components.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const totalDispatchedSets = sets.reduce((sum, item) => sum + Number(item.sets || 0), 0);
    const layerPads = sets.reduce((total, row) => total + Number(row.sets || 0) * (padsPerVehicle[String(row.vehicle_type || '').trim().toLowerCase()] || 0), 0);
    const totalRequiredInserts = sets.reduce((total, row) => {
      const vehicle = String(row.vehicle_type || '').trim().toLowerCase();
      return total + Number(row.sets || 0) * (insertConfig.get(vehicle) || 0);
    }, 0);

    const buffer = await buildLocationStockWorkbook(location);
    const subject = `Daily Inventory & Stock Position Report | ${location.location_name} | ${reportDate}`;
    const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[character]));
    const safeLocation = escapeHtml(location.location_name);
    const number = value => Number(value || 0).toLocaleString('en-IN');
    const componentRows = components.length
      ? components.map(item => `<tr><td style="padding:10px 12px;border-bottom:1px solid #e5eaf0;">${escapeHtml(item.component_type || 'Unspecified')}</td><td style="padding:10px 12px;text-align:right;border-bottom:1px solid #e5eaf0;">${number(item.quantity)}</td></tr>`).join('')
      : '<tr><td colspan="2" style="padding:12px;color:#64748b;text-align:center;">No registered components currently recorded at this location.</td></tr>';
    const html = `
      <div style="margin:0;padding:24px 12px;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;color:#243247;">
        <div style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
          <div style="padding:22px 28px;background:#17365d;color:#ffffff;">
            <div style="font-size:12px;letter-spacing:1.2px;font-weight:bold;color:#dbeafe;">UNOSTAR VALUE CHAIN</div>
            <div style="font-size:21px;font-weight:bold;margin-top:8px;">Daily Inventory &amp; Stock Position Report</div>
            <div style="font-size:13px;margin-top:7px;color:#e2e8f0;">${safeLocation} &nbsp;|&nbsp; ${escapeHtml(reportDate)}</div>
          </div>
          <div style="padding:26px 28px;">
            <p style="margin:0 0 16px;">Dear Team,</p>
            <p style="margin:0 0 18px;line-height:1.6;">Please find attached the daily stock report for <strong>${safeLocation}</strong> as of <strong>${escapeHtml(generatedAt)} IST</strong>. The summary below reflects the live inventory snapshot used to prepare the attached workbook.</p>
            <div style="font-size:14px;font-weight:bold;color:#17365d;margin:22px 0 10px;">Inventory Overview</div>
            <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;">
              <tr style="background:#eaf1f8;"><th align="left" style="padding:10px 12px;color:#17365d;">Stock Indicator</th><th align="right" style="padding:10px 12px;color:#17365d;">Quantity</th></tr>
              <tr><td style="padding:10px 12px;border-bottom:1px solid #e5eaf0;">Registered components at this location</td><td align="right" style="padding:10px 12px;border-bottom:1px solid #e5eaf0;font-weight:bold;">${number(totalComponents)}</td></tr>
              <tr><td style="padding:10px 12px;border-bottom:1px solid #e5eaf0;">Outstanding dispatched sets</td><td align="right" style="padding:10px 12px;border-bottom:1px solid #e5eaf0;font-weight:bold;">${number(totalDispatchedSets)}</td></tr>
              <tr><td style="padding:10px 12px;border-bottom:1px solid #e5eaf0;">Calculated layer pads</td><td align="right" style="padding:10px 12px;border-bottom:1px solid #e5eaf0;font-weight:bold;">${number(layerPads)}</td></tr>
              <tr><td style="padding:10px 12px;border-bottom:1px solid #e5eaf0;">Outstanding insert requirement</td><td align="right" style="padding:10px 12px;border-bottom:1px solid #e5eaf0;font-weight:bold;">${number(totalRequiredInserts)}</td></tr>
            </table>
            <div style="font-size:14px;font-weight:bold;color:#17365d;margin:22px 0 10px;">Registered Component Stock by Type</div>
            <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;">
              <tr style="background:#eaf1f8;"><th align="left" style="padding:10px 12px;color:#17365d;">Component</th><th align="right" style="padding:10px 12px;color:#17365d;">Available Quantity</th></tr>
              ${componentRows}
            </table>
            <p style="margin:20px 0 0;line-height:1.6;">Kindly review the attached detailed Excel report and update the relevant registers where manual verification or entry is required. Please bring any stock discrepancies or operational concerns to the attention of the concerned team.</p>
            <p style="margin:22px 0 0;line-height:1.6;">Regards,<br/><strong>UnoTrace – Inventory Management System</strong><br/>Unostar Value Chain Pvt. Ltd.</p>
          </div>
          <p style="margin:0 28px 18px;color:#64748b;font-size:12px;">ℹ️ ${SYSTEM_EMAIL_NOTICE}</p>
          <div style="padding:13px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;color:#64748b;font-size:11px;">This is an automatically generated daily stock report. Please do not reply to this email.</div>
        </div>
      </div>`;
    const textBody = [
      'Dear Team,',
      '',
      `Please find attached the daily stock report for ${location.location_name} as of ${generatedAt} IST.`,
      '',
      'INVENTORY OVERVIEW',
      `Registered components at this location: ${number(totalComponents)}`,
      `Outstanding dispatched sets: ${number(totalDispatchedSets)}`,
      `Calculated layer pads: ${number(layerPads)}`,
      `Outstanding insert requirement: ${number(totalRequiredInserts)}`,
      '',
      'REGISTERED COMPONENT STOCK BY TYPE',
      ...(components.length ? components.map(item => `${item.component_type || 'Unspecified'}: ${number(item.quantity)}`) : ['No registered components currently recorded at this location.']),
      '',
      'Kindly review the attached detailed Excel report and bring any stock discrepancies or operational concerns to the attention of the concerned team.',
      '',
      'Regards,',
      'UnoTrace – Inventory Management System',
      'Unostar Value Chain Pvt. Ltd.',
      '',
      'This is an automatically generated daily stock report. Please do not reply to this email.',
      '',
      'ℹ️ ' + SYSTEM_EMAIL_NOTICE,
    ].join('\n');
    const [log] = await db.query(
      "INSERT INTO email_log (event_key, template_id, recipients, subject, status, context) VALUES ('daily_stock_report', NULL, ?, ?, 'pending', ?)",
      [recipients.join(','), subject, JSON.stringify({ location_id: location.id, location_name: location.location_name, attachment: filename })]
    );
    try {
      const info = await transporter.sendMail({
        from: `"${process.env.SMTP_FROM_NAME || 'Unostar Value Chain'}" <${process.env.SMTP_FROM_EMAIL || 'info@unostar.in'}>`,
        to: recipients.join(', '),
        subject,
        text: textBody,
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

async function getMisScheduleConfig() {
  const [rows] = await db.query("SELECT setting_value FROM settings WHERE setting_key = 'daily_mis_email_config' LIMIT 1");
  if (!rows.length) return { enabled: true, time: '00:00', timezone: TZ };
  try {
    const saved = JSON.parse(rows[0].setting_value);
    return { enabled: saved.enabled === true, time: '00:00', timezone: TZ };
  } catch (_) {
    return { enabled: false, time: '00:00', timezone: TZ };
  }
}

async function saveMisScheduleConfig(enabled) {
  const value = JSON.stringify({ enabled: enabled === true, time: '00:00', timezone: TZ });
  await db.query("INSERT INTO settings (setting_key, setting_value) VALUES ('daily_mis_email_config', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)", [value]);
  return getMisScheduleConfig();
}



// Independent scheduled operational/MIS report controls. Missing or malformed
// settings fail closed so a new schedule can never email customers by default.
const REPORT_SCHEDULE_KEYS = Object.freeze({
  weekly_operational: 'report_weekly_email_config',
  weekly_mis: 'mis_weekly_email_config',
  monthly_operational: 'report_monthly_email_config',
  monthly_mis: 'mis_monthly_email_config',
  yearly_operational: 'report_yearly_email_config',
  yearly_mis: 'mis_yearly_email_config',
});

async function getReportScheduleConfig(scheduleKey) {
  const settingKey = REPORT_SCHEDULE_KEYS[scheduleKey];
  if (!settingKey) throw new Error('Invalid scheduled report key.');
  const [rows] = await db.query('SELECT setting_value FROM settings WHERE setting_key = ? LIMIT 1', [settingKey]);
  if (!rows.length) return { enabled: false, time: '00:00', timezone: TZ };
  try {
    const saved = JSON.parse(rows[0].setting_value);
    return { enabled: saved.enabled === true, time: '00:00', timezone: TZ };
  } catch (_) {
    return { enabled: false, time: '00:00', timezone: TZ };
  }
}

async function saveReportScheduleConfig(scheduleKey, enabled) {
  const settingKey = REPORT_SCHEDULE_KEYS[scheduleKey];
  if (!settingKey) throw new Error('Invalid scheduled report key.');
  const value = JSON.stringify({ enabled: enabled === true, time: '00:00', timezone: TZ });
  await db.query('INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)', [settingKey, value]);
  return getReportScheduleConfig(scheduleKey);
}

module.exports = { getScheduleConfig, saveScheduleConfig, getMisScheduleConfig, saveMisScheduleConfig, getReportScheduleConfig, saveReportScheduleConfig, buildLocationStockWorkbook, runDailyStockReport };
