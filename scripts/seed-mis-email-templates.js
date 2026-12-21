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
  body_html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f6fa;font-family:Arial,sans-serif;color:#172b4d">
    <table role="presentation" style="max-width:720px;margin:0 auto;background:#ffffff;border:1px solid #e4eaf1;border-radius:14px;overflow:hidden;width:100%;border-collapse:separate">
      <tr><td style="background:#17365d;padding:24px 28px">
        <img src="cid:unostar-logo" alt="Unostar Value Chain Pvt Ltd" width="190" style="max-width:100%;height:auto;display:block">
        <p style="margin:22px 0 6px;color:#c8d8ea;font-size:11px;letter-spacing:1.5px;font-weight:bold">CUSTOMER OPERATIONS STATEMENT</p>
        <h1 style="margin:0;color:#ffffff;font-size:25px;line-height:1.25">{{report_type}}</h1>
        <p style="margin:9px 0 0;color:#d7e3f0;font-size:13px">{{period_caption}}: {{period_label}}</p>
      </td></tr>
      <tr><td style="padding:26px 28px 8px">
        <p style="margin:0 0 6px;font-size:14px">Dear Customer,</p>
        <p style="margin:0;color:#475467;font-size:13px;line-height:1.7">Please find your packaging material movement summary for <strong>{{location_name_html}}</strong>.</p>
      </td></tr>
      <tr><td style="padding:16px 28px 8px">
        <table role="presentation" style="width:100%;border-collapse:separate;border-spacing:8px 0">
          <tr>
            <td style="width:25%;padding:14px 10px;background:#eef8f2;border:1px solid #d8eee0;border-radius:9px;text-align:center"><div style="font-size:22px;font-weight:bold;color:#067647">{{total_inward_components}}</div><div style="font-size:10px;color:#667085;margin-top:5px">COMPONENTS INWARD</div></td>
            <td style="width:25%;padding:14px 10px;background:#fff7ed;border:1px solid #fce6c8;border-radius:9px;text-align:center"><div style="font-size:22px;font-weight:bold;color:#b54708">{{total_outward_components}}</div><div style="font-size:10px;color:#667085;margin-top:5px">COMPONENTS OUTWARD</div></td>
            <td style="width:25%;padding:14px 10px;background:#f2f6fb;border:1px solid #e5edf6;border-radius:9px;text-align:center"><div style="font-size:22px;font-weight:bold;color:#17365d">{{total_current_component_stock}}</div><div style="font-size:10px;color:#667085;margin-top:5px">CURRENT COMPONENT STOCK</div></td>
            <td style="width:25%;padding:14px 10px;background:#f2f6fb;border:1px solid #e5edf6;border-radius:9px;text-align:center"><div style="font-size:22px;font-weight:bold;color:#17365d">{{total_challans}}</div><div style="font-size:10px;color:#667085;margin-top:5px">CHALLANS</div></td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:22px 28px 4px">
        <h2 style="margin:0 0 10px;font-size:14px;color:#17365d">01 &nbsp; COMPONENT-WISE MOVEMENT & STOCK</h2>
        <p style="margin:0 0 12px;color:#667085;font-size:11px;line-height:1.5">Inward and outward quantities are calculated from recorded set movements and vehicle configuration. Current stock for Pallets, Inserts, Sleeves and Lids is the RFID asset count at this destination. Layer Pads are virtual consumables, calculated from outstanding sets using the same vehicle configuration as containerController (Motorcycle: 2; Scooter: 3).</p>
        <table role="presentation" style="width:100%;border-collapse:collapse">
          <thead><tr style="background:#17365d;color:#ffffff"><th style="padding:10px;text-align:left;font-size:11px">COMPONENT</th><th style="padding:10px;text-align:right;font-size:11px">INWARD</th><th style="padding:10px;text-align:right;font-size:11px">OUTWARD</th><th style="padding:10px;text-align:right;font-size:11px">CURRENT STOCK</th></tr></thead>
          <tbody>{{component_rows}}</tbody>
        </table>
      </td></tr>
      <tr><td style="padding:24px 28px 4px">
        <h2 style="margin:0 0 10px;font-size:14px;color:#17365d">02 &nbsp; CHALLAN DETAILS</h2>
        <table role="presentation" style="width:100%;border-collapse:collapse">
          <thead><tr style="background:#f2f6fb;color:#344054"><th style="padding:9px;text-align:left;font-size:10px">CHALLAN NO.</th><th style="padding:9px;text-align:left;font-size:10px">VEHICLE</th><th style="padding:9px;text-align:right;font-size:10px">SETS</th><th style="padding:9px;text-align:left;font-size:10px">ACKNOWLEDGEMENT</th><th style="padding:9px;text-align:left;font-size:10px">DATE</th></tr></thead>
          <tbody>{{challan_rows}}</tbody>
        </table>
      </td></tr>
      <tr><td style="padding:22px 28px 4px">
        <h2 style="margin:0 0 10px;font-size:14px;color:#17365d">03 &nbsp; CURRENT STATUS & REMARKS</h2>
        <table role="presentation" style="width:100%;border-collapse:collapse">
          <tr><td style="padding:8px 10px;border-bottom:1px solid #eaecf0;font-size:12px;color:#475467">Pending acknowledgements</td><td style="padding:8px 10px;border-bottom:1px solid #eaecf0;text-align:right;font-weight:bold;font-size:12px">{{pending_challans}}</td></tr>
          <tr><td style="padding:8px 10px;border-bottom:1px solid #eaecf0;font-size:12px;color:#475467">Overdue challans (&gt;24 hours)</td><td style="padding:8px 10px;border-bottom:1px solid #eaecf0;text-align:right;font-weight:bold;font-size:12px">{{overdue_challans}}</td></tr>
          <tr><td style="padding:8px 10px;font-size:12px;color:#475467">Exceptions recorded</td><td style="padding:8px 10px;text-align:right;font-weight:bold;font-size:12px">{{exceptions}}</td></tr>
          <tr><td style="padding:8px 10px;font-size:12px;color:#475467">Average turnaround time</td><td style="padding:8px 10px;text-align:right;font-weight:bold;font-size:12px">{{avg_turnaround_hours}} hours</td></tr>
        </table>
        <p style="margin:12px 0 0;padding:12px 14px;background:#f8fafc;border-left:3px solid #5b8db8;color:#475467;font-size:12px;line-height:1.6">{{remarks}}</p>
      </td></tr>
      <tr><td style="padding:26px 28px;background:#f8fafc;border-top:1px solid #eaecf0;color:#667085;font-size:11px;line-height:1.6">
        Regards,<br><strong style="color:#17365d">UnoTrace Team</strong><br>Unostar Value Chain Pvt. Ltd.<br><br>This is an automatically generated customer-specific operational report. It contains information for the above destination only.
      </td></tr>
    </table></body></html>`,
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
