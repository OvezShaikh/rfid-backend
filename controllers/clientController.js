const db = require('../config/db');

// ── 1. GET ALL CLIENTS ──
exports.getClients = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT 
        c.*, 
        l.location_name 
      FROM clients c
      LEFT JOIN locations l ON c.location_id = l.id
      ORDER BY c.name ASC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── 2. CREATE A CLIENT ──
exports.createClient = async (req, res) => {
  const { name, contact_person, email, phone, location_id } = req.body;

  if (!name) {
    return res.status(400).json({ error: 'Client name is required.' });
  }

  try {
    const [result] = await db.query(
      'INSERT INTO clients (name, contact_person, email, phone, location_id) VALUES (?, ?, ?, ?, ?)',
      [name, contact_person || null, email || null, phone || null, location_id || null]
    );
    
    res.status(201).json({ success: true, message: 'Client created.', id: result.insertId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── 3. UPDATE A CLIENT ──
exports.updateClient = async (req, res) => {
  const { name, contact_person, email, phone, location_id, status } = req.body || {};
  const clientName = String(name || '').trim();
  const clientStatus = String(status || '').trim().toLowerCase();

  if (!clientName) return res.status(400).json({ error: 'Client name is required.' });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (status !== undefined && !['active', 'inactive'].includes(clientStatus)) {
    return res.status(400).json({ error: 'Client status must be active or inactive.' });
  }

  try {
    const [existing] = await db.query('SELECT id FROM clients WHERE id = ? LIMIT 1', [req.params.id]);
    if (!existing.length) return res.status(404).json({ error: 'Client not found.' });

    await db.query(
      `UPDATE clients
       SET name = ?, contact_person = ?, email = ?, phone = ?, location_id = ?${status !== undefined ? ', status = ?' : ''}
       WHERE id = ?`,
      [
        clientName,
        String(contact_person || '').trim() || null,
        String(email || '').trim().toLowerCase() || null,
        String(phone || '').trim() || null,
        location_id || null,
        ...(status !== undefined ? [clientStatus] : []),
        req.params.id
      ]
    );
    res.json({ success: true, message: 'Client updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── 4. DELETE A CLIENT ──
exports.deleteClient = async (req, res) => {
  try {
    try {
      const [contacts] = await db.query('SELECT COUNT(*) AS total FROM client_contacts WHERE client_id = ?', [req.params.id]);
      if (Number(contacts[0]?.total || 0) > 0) {
        return res.status(409).json({ error: 'This client has customer contacts. Remove or reassign those contacts before deleting the client.' });
      }
    } catch (contactTableError) {
      // Before the additive migration is installed, preserve the legacy delete behaviour.
      if (contactTableError.code !== 'ER_NO_SUCH_TABLE') throw contactTableError;
    }
    await db.query('DELETE FROM clients WHERE id = ?', [req.params.id]);
    res.json({ success: true, message: 'Client deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── 4. SUPER-ADMIN CUSTOMER CONTACTS ──
// Separate from clients.email / clients.phone so existing recipient data is preserved.
const CONTACT_FIELDS = [
  'notify_dc_created_email', 'notify_dc_created_sms',
  'notify_dc_acknowledged_email', 'notify_dc_acknowledged_sms',
  'notify_component_dispatch_sms', 'notify_component_received_sms', 'notify_component_returned_sms',
  'notify_mis_email', 'notify_mis_sms',
  'notify_operational_email', 'notify_operational_sms'
];

function validateContactChannels(body, email, phone) {
  const wantsEmail = [
    'notify_dc_created_email', 'notify_dc_acknowledged_email',
    'notify_mis_email', 'notify_operational_email'
  ].some((field) => body[field] === true || body[field] === 1);
  const wantsSms = [
    'notify_dc_created_sms', 'notify_dc_acknowledged_sms',
    'notify_component_dispatch_sms', 'notify_component_received_sms', 'notify_component_returned_sms',
    'notify_mis_sms', 'notify_operational_sms'
  ].some((field) => body[field] === true || body[field] === 1);
  if (wantsEmail && !email) return 'An email address is required for email notifications.';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email address.';
  if (wantsSms && !phone) return 'A mobile number is required for SMS notifications.';
  if (wantsSms) {
    const digits = phone.replace(/\D/g, '');
    const mobile = digits.length === 10 ? digits : (digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : '');
    if (!/^[6-9]\d{9}$/.test(mobile)) return 'SMS contacts must use a valid Indian 10-digit mobile number.';
  }
  return null;
}

exports.getClientContacts = async (req, res) => {
  try {
    const [clients] = await db.query('SELECT id FROM clients WHERE id = ? LIMIT 1', [req.params.id]);
    if (!clients.length) return res.status(404).json({ error: 'Client not found.' });
    const [rows] = await db.query(
      'SELECT * FROM client_contacts WHERE client_id = ? ORDER BY is_active DESC, contact_name ASC',
      [req.params.id]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.createClientContact = async (req, res) => {
  const body = req.body || {};
  const name = String(body.contact_name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  if (!name) return res.status(400).json({ error: 'Contact name is required.' });
  if (!email && !phone) return res.status(400).json({ error: 'Add at least an email address or mobile number.' });
  const channelError = validateContactChannels(body, email, phone);
  if (channelError) return res.status(400).json({ error: channelError });
  try {
    const [clients] = await db.query('SELECT id FROM clients WHERE id = ? LIMIT 1', [req.params.id]);
    if (!clients.length) return res.status(404).json({ error: 'Client not found.' });
    const values = CONTACT_FIELDS.map((field) => body[field] === true || body[field] === 1 ? 1 : 0);
    const [result] = await db.query(
      `INSERT INTO client_contacts
       (client_id, contact_name, role, email, phone, is_active, ${CONTACT_FIELDS.join(', ')})
       VALUES (?, ?, ?, ?, ?, ?, ${CONTACT_FIELDS.map(() => '?').join(', ')})`,
      [req.params.id, name, String(body.role || '').trim() || null, email || null, phone || null,
       body.is_active === false || body.is_active === 0 ? 0 : 1, ...values]
    );
    res.status(201).json({ success: true, id: result.insertId, message: 'Customer contact added. Notifications remain off unless explicitly enabled.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.updateClientContact = async (req, res) => {
  const body = req.body || {};
  const name = String(body.contact_name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').trim();
  if (!name) return res.status(400).json({ error: 'Contact name is required.' });
  if (!email && !phone) return res.status(400).json({ error: 'Add at least an email address or mobile number.' });
  const channelError = validateContactChannels(body, email, phone);
  if (channelError) return res.status(400).json({ error: channelError });
  try {
    const values = CONTACT_FIELDS.map((field) => body[field] === true || body[field] === 1 ? 1 : 0);
    const [existing] = await db.query(
      'SELECT id FROM client_contacts WHERE id = ? AND client_id = ? LIMIT 1',
      [req.params.contactId, req.params.id]
    );
    if (!existing.length) return res.status(404).json({ error: 'Customer contact not found.' });
    await db.query(
      `UPDATE client_contacts SET contact_name = ?, role = ?, email = ?, phone = ?, is_active = ?,
       ${CONTACT_FIELDS.map((field) => field + ' = ?').join(', ')}, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND client_id = ?`,
      [name, String(body.role || '').trim() || null, email || null, phone || null,
       body.is_active === false || body.is_active === 0 ? 0 : 1, ...values, req.params.contactId, req.params.id]
    );
    res.json({ success: true, message: 'Customer contact updated.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

exports.deleteClientContact = async (req, res) => {
  try {
    const [result] = await db.query(
      'DELETE FROM client_contacts WHERE id = ? AND client_id = ?',
      [req.params.contactId, req.params.id]
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Customer contact not found.' });
    res.json({ success: true, message: 'Customer contact deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};


// Read-only directory for manual communications recipient selection.
// Admin and Super Admin may view active client contacts; client management
// mutations remain Super Admin-only.
exports.getRecipientDirectory = async (_req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT
        c.id AS client_id,
        c.name AS client_name,
        cc.id AS contact_id,
        cc.contact_name,
        cc.role,
        cc.email,
        cc.phone
      FROM clients c
      LEFT JOIN client_contacts cc ON cc.client_id = c.id AND cc.is_active = 1
      WHERE LOWER(COALESCE(c.status, 'active')) = 'active'
      ORDER BY c.name ASC, cc.contact_name ASC
    `);

    const clients = new Map();
    for (const row of rows) {
      if (!clients.has(row.client_id)) {
        clients.set(row.client_id, {
          id: row.client_id,
          name: row.client_name,
          contacts: []
        });
      }
      if (row.contact_id) {
        clients.get(row.client_id).contacts.push({
          id: row.contact_id,
          contact_name: row.contact_name,
          role: row.role,
          email: row.email,
          phone: row.phone
        });
      }
    }

    return res.json(Array.from(clients.values()));
  } catch (err) {
    console.error('[CLIENT RECIPIENT DIRECTORY]', err);
    return res.status(500).json({ error: 'Unable to load client communication recipients.' });
  }
};
