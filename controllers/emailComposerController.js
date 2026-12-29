const db = require('../config/db');
const { transporter } = require('../services/mailer');
const { getScheduleConfig, saveScheduleConfig, getMisScheduleConfig, saveMisScheduleConfig, getReportScheduleConfig, saveReportScheduleConfig, runDailyStockReport, buildLocationStockWorkbook } = require('../services/dailyStockEmailService');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ATTACHMENTS = 5;
const SYSTEM_EMAIL_NOTICE = 'This is a system-generated email by UnoTrace';
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.xlsx', '.xls', '.csv', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.txt']);

function normalizeAddresses(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[;,\n]/);
  return [...new Set(list.map(item => String(item).trim().toLowerCase()).filter(Boolean))];
}

function safeHtml(value) {
  let html = String(value || '').replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(/<\s*(script|style|iframe|object|embed|svg|math|form|video|audio)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  html = html.replace(/<(?!\/?(?:p|div|br|b|strong|i|em|u|ul|ol|li|a)\b)[^>]*>/gi, '');
  return html.replace(/<(\/?)(p|div|br|b|strong|i|em|u|ul|ol|li|a)\b([^>]*)>/gi, (_match, closing, rawTag, attrs) => {
    const tag = rawTag.toLowerCase();
    if (closing) return '</' + tag + '>';
    if (tag === 'br') return '<br>';
    if (tag === 'a') {
      const match = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i);
      const href = match ? match[2].trim() : '';
      if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
        const safeHref = href.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        return '<a href="' + safeHref + '" rel="noopener noreferrer">';
      }
      return '<a>';
    }
    return '<' + tag + '>';
  });
}

exports.sendComposedEmail = async (req, res) => {
  const { to, cc, bcc, subject, body, bodyHtml, attachments = [] } = req.body || {};
  const recipients = { to: normalizeAddresses(to), cc: normalizeAddresses(cc), bcc: normalizeAddresses(bcc) };
  const allRecipients = [...new Set([...recipients.to, ...recipients.cc, ...recipients.bcc])];
  if (!allRecipients.length) return res.status(400).json({ error: 'Add at least one recipient.' });
  if (allRecipients.some(email => !EMAIL_RE.test(email))) return res.status(400).json({ error: 'One or more email addresses are invalid.' });
  if (!String(subject || '').trim()) return res.status(400).json({ error: 'Subject is required.' });
  if (!String(bodyHtml || body || '').trim()) return res.status(400).json({ error: 'Email body is required.' });
  if (!Array.isArray(attachments) || attachments.length > MAX_ATTACHMENTS) return res.status(400).json({ error: 'Maximum 5 attachments are allowed.' });

  const mailAttachments = [];
  const attachmentNames = [];
  let totalBytes = 0;
  for (const file of attachments) {
    const name = String(file?.name || '').replace(/[\\/]/g, '').trim();
    const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
    const encoded = String(file?.contentBase64 || '');
    if (!name || !ALLOWED_EXTENSIONS.has(extension) || !encoded) return res.status(400).json({ error: `Unsupported or invalid attachment: ${name || 'unnamed file'}` });
    const content = Buffer.from(encoded, 'base64');
    if (!content.length || content.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) return res.status(400).json({ error: `Invalid attachment data: ${name}` });
    if (content.length > MAX_FILE_BYTES) return res.status(400).json({ error: `${name} exceeds the 5 MB per-file limit.` });
    totalBytes += content.length;
    mailAttachments.push({ filename: name, content, contentType: String(file.contentType || 'application/octet-stream') });
    attachmentNames.push(name);
  }
  if (totalBytes > 8 * 1024 * 1024) return res.status(400).json({ error: 'Total attachment size must not exceed 8 MB.' });

  const [log] = await db.query(
    "INSERT INTO email_log (event_key, template_id, recipients, subject, status, context) VALUES ('manual_composer', NULL, ?, ?, 'pending', ?)",
    [allRecipients.join(','), String(subject).trim(), JSON.stringify({ to: recipients.to, cc: recipients.cc, bcc: recipients.bcc, attachments: attachmentNames, sent_by: req.user?.id || null })]
  );
  try {
    const info = await transporter.sendMail({
      from: `"${process.env.SMTP_FROM_NAME || 'Unostar Value Chain'}" <${process.env.SMTP_FROM_EMAIL || 'info@unostar.in'}>`,
      to: recipients.to.join(', ') || undefined,
      cc: recipients.cc.join(', ') || undefined,
      bcc: recipients.bcc.join(', ') || undefined,
      subject: String(subject).trim(),
      text: (() => {
        const plainBody = String(body || '').trim();
        return plainBody.endsWith(SYSTEM_EMAIL_NOTICE)
          ? plainBody.replace(SYSTEM_EMAIL_NOTICE, 'ℹ️ ' + SYSTEM_EMAIL_NOTICE)
          : plainBody + '\n\nℹ️ ' + SYSTEM_EMAIL_NOTICE;
      })(),
      html: (() => {
        const safeBodyHtml = safeHtml(bodyHtml || String(body || '').replace(/\n/g, '<br/>'));
        return safeBodyHtml.includes(SYSTEM_EMAIL_NOTICE)
          ? safeBodyHtml.replace(SYSTEM_EMAIL_NOTICE, 'ℹ️ ' + SYSTEM_EMAIL_NOTICE)
          : safeBodyHtml + '<p style="margin-top:16px;color:#6b7280;font-size:12px">ℹ️ ' + SYSTEM_EMAIL_NOTICE + '</p>';
      })(),
      attachments: mailAttachments,
    });
    await db.query("UPDATE email_log SET status='sent', message_id=?, sent_at=NOW() WHERE id=?", [info.messageId || null, log.insertId]);
    return res.json({ success: true, logId: log.insertId, messageId: info.messageId || null });
  } catch (error) {
    console.error('[MANUAL EMAIL DEBUG]', {
      message: error.message,
      code: error.code,
      command: error.command,
      responseCode: error.responseCode,
      response: error.response,
      stack: error.stack,
    });

    try {
      await db.query(
        "UPDATE email_log SET status='failed', error_message=? WHERE id=?",
        [String(error.message).slice(0, 1000), log.insertId]
      );
    } catch (dbError) {
      console.error('[MANUAL EMAIL DB LOG UPDATE FAILED]', dbError.message);
    }

    return res.status(502).json({
      error: 'Email delivery failed. Check server delivery logs.'
    });
  }
};

exports.getStockSchedule = async (_req, res) => {
  try { res.json(await getScheduleConfig()); }
  catch (error) { res.status(500).json({ error: 'Failed to load stock email schedule.' }); }
};

exports.updateStockSchedule = async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false.' });
  try { res.json(await saveScheduleConfig(req.body.enabled)); }
  catch (error) { res.status(500).json({ error: 'Failed to save stock email schedule.' }); }
};

exports.getMisSchedule = async (_req, res) => {
  try { res.json(await getMisScheduleConfig()); }
  catch (error) { res.status(500).json({ error: 'Failed to load daily MIS email schedule.' }); }
};

exports.updateMisSchedule = async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false.' });
  try { res.json(await saveMisScheduleConfig(req.body.enabled)); }
  catch (error) { res.status(500).json({ error: 'Failed to save daily MIS email schedule.' }); }
};

exports.getReportSchedule = async (req, res) => {
  try { res.json(await getReportScheduleConfig(req.params.scheduleKey)); }
  catch (error) {
    const invalid = error.message === 'Invalid scheduled report key.';
    res.status(invalid ? 400 : 500).json({ error: invalid ? error.message : 'Failed to load scheduled report setting.' });
  }
};

exports.updateReportSchedule = async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false.' });
  try { res.json(await saveReportScheduleConfig(req.params.scheduleKey, req.body.enabled)); }
  catch (error) {
    const invalid = error.message === 'Invalid scheduled report key.';
    res.status(invalid ? 400 : 500).json({ error: invalid ? error.message : 'Failed to save scheduled report setting.' });
  }
};

exports.sendStockReportNow = async (_req, res) => {
  try {
    const result = await runDailyStockReport();
    res.json({ success: true, result });
  } catch (error) {
    console.error('[daily-stock] manual send failed:', error);
    res.status(500).json({ error: 'Failed to generate or send stock reports.' });
  }
};


exports.downloadLocationStockWorkbook = async (req, res) => {
  const locationId = Number(req.params.locationId);
  if (!Number.isSafeInteger(locationId) || locationId <= 0) {
    return res.status(400).json({ error: 'A valid location ID is required.' });
  }

  try {
    const [locations] = await db.query(
      'SELECT id, location_name FROM locations WHERE id = ? LIMIT 1',
      [locationId]
    );
    if (!locations.length) return res.status(404).json({ error: 'Location not found.' });

    const location = locations[0];
    const workbookBuffer = await buildLocationStockWorkbook(location);
    const safeName = String(location.location_name || 'Location')
      .replace(/[^a-z0-9_-]/gi, '-')
      .replace(/-+/g, '-');
    const dateStamp = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const filename = `UnoTrace-Stock-${safeName}-${dateStamp}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(Buffer.from(workbookBuffer));
  } catch (error) {
    console.error('[stock-workbook] download failed:', error);
    return res.status(500).json({ error: 'Failed to generate the location stock workbook.' });
  }
};
