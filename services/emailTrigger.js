// services/emailTrigger.js
const db = require('../config/db');
const { transporter } = require('./mailer');
const path = require('path');
const fs = require('fs');
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'unostar-logo.png');
const LOGO_CID = 'unostar-logo';

function render(str, vars) {
  if (!str) return '';
  return str.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, p) => {
    const v = p.split('.').reduce((o, k) => (o == null ? o : o[k]), vars);
    return v == null ? '' : String(v);
  });
}

async function resolveCustomerContactEmails(eventKey, context = {}) {
  let locationId = null;
  let preferenceField = null;
  if (eventKey === 'dc_created') {
    locationId = context.to_location_id || context.location_id || null;
    preferenceField = 'notify_dc_created_email';
  } else if (eventKey === 'dc_acknowledged' || eventKey === 'dc_received') {
    locationId = context.from_location_id || context.location_id || null;
    preferenceField = 'notify_dc_acknowledged_email';
  } else if (String(eventKey).startsWith('mis_')) {
    locationId = context.location_id || null;
    preferenceField = 'notify_mis_email';
  } else if (eventKey === 'dock_tat_daily') {
    const [rows] = await db.query(
      `SELECT DISTINCT cc.email
       FROM client_contacts cc
       INNER JOIN clients c ON c.id = cc.client_id
       WHERE c.status = 'active' AND cc.is_active = 1
         AND cc.notify_operational_email = 1
         AND cc.email IS NOT NULL AND TRIM(cc.email) <> ''`
    );
    return rows.map(row => String(row.email).trim().toLowerCase());
  } else {
    return [];
  }
  if (!locationId) return [];
  const [rows] = await db.query(
    `SELECT DISTINCT cc.email
     FROM client_contacts cc
     INNER JOIN clients c ON c.id = cc.client_id
     WHERE c.location_id = ? AND c.status = 'active'
       AND cc.is_active = 1 AND cc.${preferenceField} = 1
       AND cc.email IS NOT NULL AND TRIM(cc.email) <> ''`,
    [locationId]
  );
  return rows.map(row => String(row.email).trim().toLowerCase());
}

async function resolveRecipients(locationId, options = {}) {
  const strictLocation = options.strictLocation === true;
  if (strictLocation && !locationId) return [];

  let groups;
  if (strictLocation) {
    [groups] = await db.query(`
      SELECT g.id, m.email
      FROM email_groups g
      LEFT JOIN email_group_members m ON m.group_id = g.id
      WHERE g.is_active = 1 AND g.location_id = ?
    `, [locationId]);
  } else if (locationId) {
    [groups] = await db.query(`
      SELECT g.id, m.email
      FROM email_groups g
      LEFT JOIN email_group_members m ON m.group_id = g.id
      WHERE g.is_active = 1
        AND (g.location_id = ? OR g.location_id IS NULL)
    `, [locationId]);
  } else {
    [groups] = await db.query(`
      SELECT g.id, m.email
      FROM email_groups g
      LEFT JOIN email_group_members m ON m.group_id = g.id
      WHERE g.is_active = 1
    `);
  }

  const emails = new Set();
  groups.forEach((g) => {
    if (g.email) emails.add(g.email.trim().toLowerCase());
  });

  // Customer MIS must never fall back to global legacy recipients.
  if (!strictLocation) {
    const [legacy] = await db.query(
      `SELECT setting_value FROM settings WHERE setting_key = 'email_recipients'`
    );
    if (legacy.length) {
      try {
        JSON.parse(legacy[0].setting_value).forEach((e) => emails.add(String(e).trim().toLowerCase()));
      } catch (_) {}
    }
  }
  return [...emails];
}

/**
 * Trigger an email event.
 * @param {string} eventKey
 * @param {object} context
 * @param {object} [options] - optional extras
 * @param {Array<{filename:string, path?:string, content?:Buffer, cid?:string}>} [options.attachments]
 */
async function trigger(eventKey, context, options = {}) {
  const startedAt = new Date();

  const [tplRows] = await db.query(
    `SELECT * FROM email_templates WHERE event_key = ? AND is_active = 1 LIMIT 1`,
    [eventKey]
  );
  if (tplRows.length === 0) {
    console.warn(`[email] no active template for "${eventKey}" — skipping`);
    return { skipped: true, reason: 'no template' };
  }
  const tpl = tplRows[0];

  const locationId = context.location_id || context.from_location_id || context.to_location_id || null;
const recipients = await resolveRecipients(locationId, { strictLocation: options.locationOnlyRecipients === true });

// ADDITIVE: allow caller to explicitly override recipients (e.g. "Send test email" button).
// If not provided, behaviour is identical to before.
const override = Array.isArray(context.override_recipients) ? context.override_recipients : null;
const finalRecipients = options.locationOnlyRecipients === true
  ? recipients
  : (override && override.length ? override : recipients);

// Add only customer contacts that a Super Admin explicitly subscribed.
// Existing group, legacy and override recipients retain their previous behaviour.
let customerEmails = [];
if (!(override && override.length)) {
  try {
    customerEmails = await resolveCustomerContactEmails(eventKey, context);
  } catch (contactError) {
    // Contact-directory problems must never interrupt the established email pipeline.
    console.warn('[email] customer contact lookup skipped; preserving existing recipients:', contactError.message);
  }
}
const combinedRecipients = [...new Set([...finalRecipients, ...customerEmails].map(email => String(email).trim().toLowerCase()).filter(Boolean))];

if (combinedRecipients.length === 0) {
  console.warn(`[email] no recipients for location ${locationId} on "${eventKey}" — skipping`);
  return { skipped: true, reason: 'no recipients' };
}

  const vars = {
    ...context,
    created_at: context.created_at || new Date().toLocaleString('en-IN'),
    received_at: context.received_at || new Date().toLocaleString('en-IN'),
    returned_at: context.returned_at || new Date().toLocaleString('en-IN'),
  };
  const subject = render(tpl.subject, vars);
  const html = render(tpl.body_html, vars);
  const text = render(tpl.body_text, vars);

  const [logResult] = await db.query(
    `INSERT INTO email_log (event_key, template_id, recipients, subject, status, context)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
    [eventKey, tpl.id, combinedRecipients.join(','), subject, JSON.stringify(context)]
  );
  const logId = logResult.insertId;

  try {
    const mailOptions = {
      from: `"${process.env.SMTP_FROM_NAME || 'RFID Tracking Pool'}" <${process.env.SMTP_FROM_EMAIL || 'info@unostar.in'}>`,
      to: combinedRecipients.join(', '),
      subject, text, html,
    };

    // Build attachments: logo (inline CID) + caller-supplied files
    const attachments = [];
    if (fs.existsSync(LOGO_PATH)) {
      attachments.push({ filename: 'unostar-logo.png', path: LOGO_PATH, cid: LOGO_CID });
    } else {
      console.warn(`[email] logo missing at ${LOGO_PATH} — sending without logo`);
    }
    if (Array.isArray(options.attachments)) {
      attachments.push(...options.attachments);
    }
    if (attachments.length > 0) {
      mailOptions.attachments = attachments;
    }

    const info = await transporter.sendMail(mailOptions);

    await db.query(
      `UPDATE email_log SET status='sent', message_id=?, sent_at=NOW() WHERE id=?`,
      [info.messageId || null, logId]
    );

    console.log(`[email] ${eventKey} → ${combinedRecipients.length} recipient(s) in ${Date.now() - startedAt}ms`);
    return { sent: true, recipients: combinedRecipients.length, messageId: info.messageId, logId };
  } catch (err) {
    await db.query(
      `UPDATE email_log SET status='failed', error_message=? WHERE id=?`,
      [err.message, logId]
    );
    console.error(`[email] ${eventKey} FAILED:`, err.message);
    return { sent: false, error: err.message, logId };
  }
}

module.exports = { trigger, resolveRecipients, render };