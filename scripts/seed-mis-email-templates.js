// scripts/seed-mis-email-templates.js
// Inserts the four MIS templates without overwriting existing RFID email templates.
require('dotenv').config();
const db = require('../config/db');

const periods = ['daily', 'week', 'month', 'year'];
const templates = periods.map((period) => ({
  event_key: `mis_${period}`,
  name: `MIS Report — ${period.charAt(0).toUpperCase() + period.slice(1)}`,
  subject: `UnoTrace ${period.toUpperCase()} MIS Report — {{period_label}}`,
  body_html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f8fafc;font-family:Arial,sans-serif;color:#101828">
    <table role="presentation" style="max-width:620px;margin:auto;background:#fff;border:1px solid #eaecf0;border-radius:12px;padding:28px;width:100%">
      <tr><td><img src="cid:unostar-logo" alt="Unostar Value Chain" width="210" style="max-width:100%;height:auto"></td></tr>
      <tr><td><p style="color:#175cd3;font-size:11px;font-weight:bold;letter-spacing:1px">MANAGEMENT REPORT</p>
        <h2 style="margin:8px 0">Management Information System Report</h2>
        <p style="color:#667085">Reporting period: <strong>{{period_label}}</strong></p></td></tr>
      <tr><td><table role="presentation" style="width:100%;border-collapse:collapse">
        <tr><td style="padding:10px;border-bottom:1px solid #eaecf0">Delivery Challans</td><td style="padding:10px;text-align:right;border-bottom:1px solid #eaecf0"><strong>{{total_challans}}</strong></td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eaecf0">Sets Dispatched</td><td style="padding:10px;text-align:right;border-bottom:1px solid #eaecf0"><strong>{{total_sets}}</strong></td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eaecf0">Sets Returned</td><td style="padding:10px;text-align:right;border-bottom:1px solid #eaecf0"><strong>{{returned_sets}}</strong></td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eaecf0">Outstanding Sets</td><td style="padding:10px;text-align:right;border-bottom:1px solid #eaecf0"><strong>{{outstanding_sets}}</strong></td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eaecf0">Exceptions</td><td style="padding:10px;text-align:right;border-bottom:1px solid #eaecf0"><strong>{{exceptions}}</strong></td></tr>
        <tr><td style="padding:10px;border-bottom:1px solid #eaecf0">Overdue Challans</td><td style="padding:10px;text-align:right;border-bottom:1px solid #eaecf0"><strong>{{overdue_challans}}</strong></td></tr>
        <tr><td style="padding:10px">Average Turnaround</td><td style="padding:10px;text-align:right"><strong>{{avg_turnaround_hours}} hours</strong></td></tr>
      </table></td></tr>
      <tr><td style="padding-top:18px;color:#667085;font-size:12px">Detailed MIS workbook is attached. Automated notification from Unostar RFID Tracking Pool.</td></tr>
    </table></body></html>`,
  body_text: `UnoTrace ${period.toUpperCase()} MIS Report

Period: {{period_label}}
Delivery Challans: {{total_challans}}
Sets Dispatched: {{total_sets}}
Sets Returned: {{returned_sets}}
Outstanding Sets: {{outstanding_sets}}
Exceptions: {{exceptions}}
Overdue Challans: {{overdue_challans}}
Average Turnaround: {{avg_turnaround_hours}} hours

Detailed MIS workbook is attached.
Automated by Unostar RFID Tracking Pool.`,
}));

async function run() {
  for (const template of templates) {
    await db.query(
      `INSERT INTO email_templates (event_key, name, subject, body_html, body_text, is_active)
       VALUES (?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE event_key = VALUES(event_key)`,
      [template.event_key, template.name, template.subject, template.body_html, template.body_text]
    );
    console.log(`MIS template ready: ${template.event_key}`);
  }
  console.log('MIS email templates inserted without changing existing templates.');
  process.exit(0);
}

run().catch((error) => {
  console.error('MIS template setup failed:', error.message);
  process.exit(1);
});
