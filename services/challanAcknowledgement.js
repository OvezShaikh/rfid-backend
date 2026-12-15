const crypto = require('crypto');
const db = require('../config/db');

function createToken() {
  return crypto.randomBytes(32).toString('hex');
}

async function createAcknowledgement(conn, challanId) {
  const token = createToken();
  await conn.query(
    "INSERT INTO challan_acknowledgements (challan_id, token, status) VALUES (?, ?, 'pending')",
    [challanId, token]
  );
  return token;
}

async function getOrCreateAcknowledgement(challanId) {
  const [rows] = await db.query(
    'SELECT token, status, acknowledged_by, acknowledged_at FROM challan_acknowledgements WHERE challan_id = ? LIMIT 1',
    [challanId]
  );
  if (rows.length) return rows[0];

  const token = createToken();
  try {
    await db.query(
      "INSERT INTO challan_acknowledgements (challan_id, token, status) VALUES (?, ?, 'pending')",
      [challanId, token]
    );
    return { token, status: 'pending', acknowledged_by: null, acknowledged_at: null };
  } catch (error) {
    // A concurrent request may have created the row first.
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const [existing] = await db.query(
      'SELECT token, status, acknowledged_by, acknowledged_at FROM challan_acknowledgements WHERE challan_id = ? LIMIT 1',
      [challanId]
    );
    if (!existing.length) throw error;
    return existing[0];
  }
}

module.exports = { createAcknowledgement, getOrCreateAcknowledgement };
