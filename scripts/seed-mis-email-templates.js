// scripts/seed-mis-email-templates.js
// Creates or refreshes only the four MIS templates; other email templates are not changed.
require('dotenv').config();
const db = require('../config/db');

const periodCopy = {
  daily: { name: 'Daily MIS Report', heading: 'DAILY MIS REPORT', subject: 'UnoTrace DAILY MIS REPORT - {{period_label}}' },
  week: { name: 'Weekly MIS Report', heading: 'WEEKLY MIS REPORT', subject: 'UnoTrace WEEKLY MIS REPORT - {{period_label}}' },
  month: { name: 'Monthly MIS Report', heading: 'MONTHLY MIS REPORT', subject: 'UnoTrace MONTHLY MIS REPORT - {{period_label}}' },
  year: { name: 'Yearly MIS Report', heading: 'YEARLY MIS REPORT', subject: 'UnoTrace YEARLY MIS REPORT - {{period_label}}' },
};
const periods = ['daily', 'week', 'month', 'year'];
const templates = periods.map((period) => ({
  event_key: `mis_${period}`,
  name: periodCopy[period].name,
  subject: periodCopy[period].subject,
  body_html: `<!doctype html><html><body style="margin:0;padding:12px;background:#f3f6fa;font-family:Arial,Helvetica,sans-serif;color:#172b4d">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e4eaf1;border-radius:12px;overflow:hidden;width:100%">
      <tr><td style="background:#17365d;padding:24px 22px 22px">
        <img src="cid:unostar-logo" alt="Unostar Value Chain Pvt Ltd" width="176" style="max-width:100%;height:auto;display:block">
        <p style="margin:20px 0 7px;color:#c8d8ea;font-size:10px;letter-spacing:1.4px;font-weight:bold">CUSTOMER OPERATIONS STATEMENT</p>
        <h1 style="margin:0;color:#ffffff;font-size:24px;line-height:1.25;font-weight:700">{{report_type}}</h1>
        <p style="margin:9px 0 0;color:#d7e3f0;font-size:13px;line-height:1.5">{{period_caption}}: <strong>{{period_label}}</strong></p>
      </td></tr>
      <tr><td style="padding:22px 22px 8px">
        <p style="margin:0 0 7px;font-size:14px;font-weight:bold;color:#17365d">Dear Customer,</p>
        <p style="margin:0;color:#475467;font-size:13px;line-height:1.65">Please find below the packaging material movement and stock statement for <strong>{{location_name_html}}</strong>.</p>
      </td></tr>
      <tr><td style="padding:14px 16px 4px">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:separate;border-spacing:6px">
          <tr>
            <td width="50%" valign="top" style="width:50%;padding:0 3px 6px 0">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef8f2;border:1px solid #d8eee0;border-radius:9px"><tr><td style="padding:14px 10px;text-align:center"><div style="font-size:25px;line-height:1.2;font-weight:bold;color:#067647">{{total_inward_components}}</div><div style="font-size:10px;line-height:1.4;color:#475467;margin-top:6px;font-weight:bold">COMPONENTS INWARD</div></td></tr></table>
            </td>
            <td width="50%" valign="top" style="width:50%;padding:0 0 6px 3px">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fce6c8;border-radius:9px"><tr><td style="padding:14px 10px;text-align:center"><div style="font-size:25px;line-height:1.2;font-weight:bold;color:#b54708">{{total_outward_components}}</div><div style="font-size:10px;line-height:1.4;color:#475467;margin-top:6px;font-weight:bold">COMPONENTS OUTWARD</div></td></tr></table>
            </td>
          </tr>
          <tr>
            <td width="50%" valign="top" style="width:50%;padding:0 3px 0 0">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f6fb;border:1px solid #e5edf6;border-radius:9px"><tr><td style="padding:14px 10px;text-align:center"><div style="font-size:25px;line-height:1.2;font-weight:bold;color:#17365d">{{total_current_component_stock}}</div><div style="font-size:10px;line-height:1.4;color:#475467;margin-top:6px;font-weight:bold">CURRENT COMPONENT STOCK</div></td></tr></table>
            </td>
            <td width="50%" valign="top" style="width:50%;padding:0 0 0 3px">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f6fb;border:1px solid #e5edf6;border-radius:9px"><tr><td style="padding:14px 10px;text-align:center"><div style="font-size:25px;line-height:1.2;font-weight:bold;color:#17365d">{{total_challans}}</div><div style="font-size:10px;line-height:1.4;color:#475467;margin-top:6px;font-weight:bold">CHALLANS</div></td></tr></table>
            </td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:24px 22px 5px">
        <h2 style="margin:0 0 11px;padding-bottom:9px;border-bottom:2px solid #e8eef5;font-size:14px;line-height:1.4;color:#17365d">01 &nbsp; COMPONENT MOVEMENT &amp; STOCK</h2>
        <p style="margin:0 0 14px;color:#667085;font-size:11px;line-height:1.6">Inward and outward quantities are based on recorded set movements and vehicle configuration. Current stock for Pallets, Inserts, Sleeves and Lids reflects the RFID asset count at this destination. Layer Pads are virtual consumables calculated from outstanding sets using the configured vehicle quantities (Motorcycle: 2; Scooter: 3).</p>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;table-layout:auto">
          <thead><tr style="background:#17365d;color:#ffffff">
            <th width="34%" style="width:34%;padding:10px 6px;text-align:left;white-space:nowrap;font-size:9px;line-height:1.2;color:#ffffff">COMPONENT</th>
            <th width="18%" style="width:18%;padding:10px 4px;text-align:right;white-space:nowrap;font-size:9px;line-height:1.2;color:#ffffff">INWARD</th>
            <th width="18%" style="width:18%;padding:10px 4px;text-align:right;white-space:nowrap;font-size:9px;line-height:1.2;color:#ffffff">OUTWARD</th>
            <th width="30%" style="width:30%;padding:10px 4px;text-align:right;white-space:nowrap;font-size:9px;line-height:1.2;color:#ffffff">STOCK</th>
          </tr></thead>
          <tbody>{{component_rows}}</tbody>
        </table>
        <p style="margin:9px 0 0;color:#98a2b3;font-size:10px;line-height:1.5">Quantities are shown in component units.</p>
      </td></tr>
      <tr><td style="padding:24px 22px 5px">
        <h2 style="margin:0 0 11px;padding-bottom:9px;border-bottom:2px solid #e8eef5;font-size:14px;line-height:1.4;color:#17365d">02 &nbsp; CHALLAN DETAILS</h2>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;table-layout:auto">
          <thead><tr style="background:#f2f6fb;color:#344054">
            <th width="24%" style="width:24%;padding:9px 3px;text-align:left;white-space:nowrap;font-size:8px;line-height:1.2">CHALLAN</th>
            <th width="23%" style="width:23%;padding:9px 3px;text-align:left;white-space:nowrap;font-size:8px;line-height:1.2">VEHICLE</th>
            <th width="9%" style="width:9%;padding:9px 2px;text-align:right;white-space:nowrap;font-size:8px;line-height:1.2">SETS</th>
            <th width="22%" style="width:22%;padding:9px 3px;text-align:left;white-space:nowrap;font-size:8px;line-height:1.2">STATUS</th>
            <th width="22%" style="width:22%;padding:9px 3px;text-align:left;white-space:nowrap;font-size:8px;line-height:1.2">DATE</th>
          </tr></thead>
          <tbody>{{challan_rows}}</tbody>
        </table>
      </td></tr>
      <tr><td style="padding:24px 22px 22px">
        <h2 style="margin:0 0 11px;padding-bottom:9px;border-bottom:2px solid #e8eef5;font-size:14px;line-height:1.4;color:#17365d">03 &nbsp; CURRENT STATUS &amp; REMARKS</h2>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse">
          <tr><td style="padding:11px 10px;border-bottom:1px solid #eaecf0;font-size:12px;line-height:1.4;color:#475467">Pending acknowledgements</td><td style="padding:11px 10px;border-bottom:1px solid #eaecf0;text-align:right;font-weight:bold;font-size:13px;color:#17365d">{{pending_challans}}</td></tr>
          <tr><td style="padding:11px 10px;border-bottom:1px solid #eaecf0;font-size:12px;line-height:1.4;color:#475467">Overdue challans (&gt;24 hours)</td><td style="padding:11px 10px;border-bottom:1px solid #eaecf0;text-align:right;font-weight:bold;font-size:13px;color:#17365d">{{overdue_challans}}</td></tr>
          <tr><td style="padding:11px 10px;border-bottom:1px solid #eaecf0;font-size:12px;line-height:1.4;color:#475467">Exceptions recorded</td><td style="padding:11px 10px;border-bottom:1px solid #eaecf0;text-align:right;font-weight:bold;font-size:13px;color:#17365d">{{exceptions}}</td></tr>
          <tr><td style="padding:11px 10px;font-size:12px;line-height:1.4;color:#475467">Average turnaround time</td><td style="padding:11px 10px;text-align:right;font-weight:bold;font-size:13px;color:#17365d">{{avg_turnaround_hours}} hrs</td></tr>
        </table>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin-top:14px;background:#f5f8fc;border-left:3px solid #5b8db8"><tr><td style="padding:13px 14px;color:#475467;font-size:12px;line-height:1.6"><strong style="color:#17365d">Operational remarks</strong><br>{{remarks}}</td></tr></table>
      </td></tr>
      <tr><td style="padding:22px;background:#f8fafc;border-top:1px solid #eaecf0;color:#667085;font-size:11px;line-height:1.7">
        Regards,<br><strong style="color:#17365d;font-size:13px">UnoTrace Team</strong><br>Unostar Value Chain Pvt. Ltd.<br><br><span style="font-size:10px;color:#98a2b3">This is an automatically generated customer-specific operational report. It contains information for the above destination only.</span>
      </td></tr>
    </table></body></html>` ,
  body_text: `${periodCopy[period].heading}

Customer / Destination: {{location_name}}
{{period_caption}}: {{period_label}}

DISPATCH SUMMARY
Delivery challans: {{total_challans}}
Sets dispatched: {{total_sets}}
Sets returned: {{returned_sets}}
Outstanding sets: {{outstanding_sets}}

COMPONENT-WISE MATERIAL MOVEMENT
Component | Inward | Outward | Current Stock
Layer Pads are virtual consumables calculated from outstanding sets using the vehicle configuration (Motorcycle: 2; Scooter: 3).
{{component_text}}

CHALLAN DETAILS
{{challan_text}}

CURRENT STATUS
Pending acknowledgements: {{pending_challans}}
Overdue challans (>24 hours): {{overdue_challans}}
Exceptions recorded: {{exceptions}}
Average turnaround time: {{avg_turnaround_hours}} hours

REMARKS
{{remarks}}

Regards,
UnoTrace Team
Unostar Value Chain Pvt. Ltd.
This is an automatically generated customer-specific report. No all-location stock workbook is attached.`


}));

async function run() {
  for (const template of templates) {
    await db.query(
      `INSERT INTO email_templates (event_key, name, subject, body_html, body_text, is_active)
       VALUES (?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         subject = VALUES(subject),
         body_html = VALUES(body_html),
         body_text = VALUES(body_text)`,
      [template.event_key, template.name, template.subject, template.body_html, template.body_text]
    );
    console.log(`MIS template ready: ${template.event_key}`);
  }
  console.log('MIS email templates inserted without changing non-MIS email templates.');
  process.exit(0);
}

run().catch((error) => {
  console.error('MIS template setup failed:', error.message);
  process.exit(1);
});
