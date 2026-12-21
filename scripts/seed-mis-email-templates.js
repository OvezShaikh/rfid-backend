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
  body_html: `<!doctype html><html><body style="margin:0;padding:0;background:#eef2f7;font-family:Arial,Helvetica,sans-serif;color:#243247">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#eef2f7"><tr><td align="center" style="padding:18px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;background:#ffffff;border:1px solid #dce4ee;border-collapse:collapse">
<tr><td style="background:#17365d;padding:26px 24px 24px">
<img src="cid:unostar-logo" alt="Unostar Value Chain Pvt Ltd" width="180" style="display:block;width:180px;max-width:100%;height:auto">
<p style="margin:22px 0 8px;color:#c7d7e8;font-size:12px;line-height:16px;letter-spacing:1.4px;font-weight:bold">CUSTOMER OPERATIONS STATEMENT</p>
<h1 style="margin:0;color:#ffffff;font-size:26px;line-height:32px;font-weight:700">{{report_type}}</h1>
<p style="margin:10px 0 0;color:#dce7f2;font-size:14px;line-height:21px">{{period_caption}}: <strong>{{period_label}}</strong></p>
</td></tr>
<tr><td style="padding:26px 24px 12px"><p style="margin:0 0 9px;color:#17365d;font-size:16px;line-height:22px;font-weight:bold">Dear Customer,</p><p style="margin:0;color:#475467;font-size:14px;line-height:22px">Please find below the packaging material movement and stock statement for <strong>{{location_name_html}}</strong>.</p></td></tr>
<tr><td style="padding:12px 18px 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
<tr><td width="50%" style="width:50%;padding:5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eff8f2;border:1px solid #cfe8d7"><tr><td align="center" style="padding:17px 8px"><div style="font-size:28px;line-height:32px;font-weight:bold;color:#067647">{{total_inward_components}}</div><div style="padding-top:7px;font-size:11px;line-height:15px;font-weight:bold;color:#344054">COMPONENTS INWARD</div></td></tr></table></td><td width="50%" style="width:50%;padding:5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#fff7ed;border:1px solid #f5dfc5"><tr><td align="center" style="padding:17px 8px"><div style="font-size:28px;line-height:32px;font-weight:bold;color:#b54708">{{total_outward_components}}</div><div style="padding-top:7px;font-size:11px;line-height:15px;font-weight:bold;color:#344054">COMPONENTS OUTWARD</div></td></tr></table></td></tr>
<tr><td width="50%" style="width:50%;padding:5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5fb;border:1px solid #dce6f2"><tr><td align="center" style="padding:17px 8px"><div style="font-size:28px;line-height:32px;font-weight:bold;color:#17365d">{{total_current_component_stock}}</div><div style="padding-top:7px;font-size:11px;line-height:15px;font-weight:bold;color:#344054">CURRENT COMPONENT STOCK</div></td></tr></table></td><td width="50%" style="width:50%;padding:5px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f1f5fb;border:1px solid #dce6f2"><tr><td align="center" style="padding:17px 8px"><div style="font-size:28px;line-height:32px;font-weight:bold;color:#17365d">{{total_current_component_stock}}</div><div style="padding-top:7px;font-size:11px;line-height:15px;font-weight:bold;color:#344054">CURRENT COMPONENT STOCK</div></td></tr></table></td></tr></table></td></tr>
<tr><td style="padding:27px 24px 7px"><h2 style="margin:0 0 13px;padding:0 0 11px;border-bottom:2px solid #e6edf5;color:#17365d;font-size:16px;line-height:21px">01 &nbsp; COMPONENT MOVEMENT &amp; STOCK</h2><p style="margin:0 0 15px;color:#526176;font-size:13px;line-height:20px">Inward and outward quantities are based on recorded set movements and vehicle configuration. Current stock for Pallets, Inserts, Sleeves and Lids reflects the RFID asset count at this destination. Layer Pads are virtual consumables calculated from outstanding sets (Motorcycle: 2; Scooter: 3).</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse"><thead><tr style="background:#17365d"><th width="34%" align="left" style="width:34%;padding:12px 8px;color:#fff;font-size:11px;line-height:15px;white-space:nowrap">COMPONENT</th><th width="18%" align="right" style="width:18%;padding:12px 5px;color:#fff;font-size:11px;line-height:15px;white-space:nowrap">INWARD</th><th width="18%" align="right" style="width:18%;padding:12px 5px;color:#fff;font-size:11px;line-height:15px;white-space:nowrap">OUTWARD</th><th width="30%" align="right" style="width:30%;padding:12px 7px;color:#fff;font-size:11px;line-height:15px;white-space:nowrap">STOCK</th></tr></thead><tbody>{{component_rows}}</tbody></table><p style="margin:10px 0 0;color:#7b8798;font-size:11px;line-height:16px">All quantities are shown in component units.</p></td></tr>
<tr><td style="padding:27px 24px 7px"><h2 style="margin:0 0 13px;padding:0 0 11px;border-bottom:2px solid #e6edf5;color:#17365d;font-size:16px;line-height:21px">02 &nbsp; CHALLAN DETAILS</h2>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse"><thead><tr style="background:#edf2f8"><th width="24%" align="left" style="width:24%;padding:11px 5px;color:#344054;font-size:10px;line-height:14px;white-space:nowrap">CHALLAN NO.</th><th width="23%" align="left" style="width:23%;padding:11px 4px;color:#344054;font-size:10px;line-height:14px;white-space:nowrap">VEHICLE</th><th width="9%" align="right" style="width:9%;padding:11px 3px;color:#344054;font-size:10px;line-height:14px;white-space:nowrap">SETS</th><th width="22%" align="left" style="width:22%;padding:11px 4px;color:#344054;font-size:10px;line-height:14px;white-space:nowrap">STATUS</th><th width="22%" align="left" style="width:22%;padding:11px 4px;color:#344054;font-size:10px;line-height:14px;white-space:nowrap">DATE</th></tr></thead><tbody>{{challan_rows}}</tbody></table></td></tr>
<tr><td style="padding:27px 24px 25px"><h2 style="margin:0 0 13px;padding:0 0 11px;border-bottom:2px solid #e6edf5;color:#17365d;font-size:16px;line-height:21px">03 &nbsp; CURRENT STATUS &amp; REMARKS</h2><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
<tr><td style="padding:13px 10px;border-bottom:1px solid #e7ecf2;color:#475467;font-size:13px;line-height:18px">Pending acknowledgements</td><td align="right" style="padding:13px 10px;border-bottom:1px solid #e7ecf2;color:#17365d;font-size:14px;font-weight:bold">{{pending_challans}}</td></tr><tr><td style="padding:13px 10px;border-bottom:1px solid #e7ecf2;color:#475467;font-size:13px;line-height:18px">Overdue challans (&gt;24 hours)</td><td align="right" style="padding:13px 10px;border-bottom:1px solid #e7ecf2;color:#17365d;font-size:14px;font-weight:bold">{{overdue_challans}}</td></tr><tr><td style="padding:13px 10px;border-bottom:1px solid #e7ecf2;color:#475467;font-size:13px;line-height:18px">Exceptions recorded</td><td align="right" style="padding:13px 10px;border-bottom:1px solid #e7ecf2;color:#17365d;font-size:14px;font-weight:bold">{{exceptions}}</td></tr><tr><td style="padding:13px 10px;color:#475467;font-size:13px;line-height:18px">Average turnaround time</td><td align="right" style="padding:13px 10px;color:#17365d;font-size:14px;font-weight:bold">{{avg_turnaround_hours}} hrs</td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin-top:16px;background:#f3f6fa;border-left:4px solid #477ba8"><tr><td style="padding:15px 16px;color:#475467;font-size:13px;line-height:20px"><strong style="color:#17365d">Operational remarks</strong><br>{{remarks}}</td></tr></table></td></tr>
<tr><td style="padding:23px 24px;background:#f7f9fc;border-top:1px solid #e2e8f0;color:#667085;font-size:12px;line-height:19px">Regards,<br><strong style="color:#17365d;font-size:15px">UnoTrace Team</strong><br>Unostar Value Chain Pvt. Ltd.<br><br><span style="color:#8a96a8;font-size:11px;line-height:17px">This is an automatically generated customer-specific operational report. It contains information for the above destination only.</span></td></tr></table></td></tr></table></body></html>`,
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
