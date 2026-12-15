const db = require('../config/db');

exports.getByToken = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT dc.id AS challan_id, dc.challan_no, dc.challan_date, dc.created_at,
             dc.vehicle_no, dc.driver_name, dc.status AS dispatch_status,
             source.location_name AS from_location,
             destination.location_name AS to_location,
             ack.status AS acknowledgement_status,
             ack.acknowledged_at, u.username AS acknowledged_by
      FROM challan_acknowledgements ack
      JOIN delivery_challans dc ON dc.id = ack.challan_id
      LEFT JOIN locations source ON source.id = dc.from_location_id
      LEFT JOIN locations destination ON destination.id = dc.to_location_id
      LEFT JOIN users u ON u.id = ack.acknowledged_by
      WHERE ack.token = ? LIMIT 1
    `, [req.params.token]);

    if (!rows.length) return res.status(404).json({ error: 'This DC acknowledgement link is invalid.' });
    return res.json(rows[0]);
  } catch (error) {
    console.error('[dc-ack] lookup failed:', error);
    return res.status(500).json({ error: 'Unable to load DC acknowledgement details.' });
  }
};

exports.confirm = async (req, res) => {
  const conn = await db.getConnection();
  try {
    // Backend authorization is authoritative; role IDs 1 and 2 are the existing Admin/Super Admin roles.
    if (![1, 2].includes(Number(req.user.role_id))) {
      return res.status(403).json({ error: 'Only Admin and Super Admin users can acknowledge a DC.' });
    }

    await conn.beginTransaction();
    const [rows] = await conn.query(
      'SELECT id, challan_id, status, acknowledged_by, acknowledged_at FROM challan_acknowledgements WHERE token = ? FOR UPDATE',
      [req.params.token]
    );
    if (!rows.length) {
      await conn.rollback();
      return res.status(404).json({ error: 'This DC acknowledgement link is invalid.' });
    }

    const ack = rows[0];
    if (ack.status === 'acknowledged') {
      await conn.rollback();
      return res.status(409).json({
        error: 'This DC has already been acknowledged.',
        acknowledgement_status: ack.status,
        acknowledged_by: ack.acknowledged_by,
        acknowledged_at: ack.acknowledged_at,
      });
    }

    await conn.query(
      "UPDATE challan_acknowledgements SET status = 'acknowledged', acknowledged_by = ?, acknowledged_at = NOW() WHERE id = ?",
      [req.user.id, ack.id]
    );
    await conn.commit();

    const [userRows] = await db.query('SELECT username FROM users WHERE id = ? LIMIT 1', [req.user.id]);
    return res.json({
      success: true,
      acknowledgement_status: 'acknowledged',
      challan_id: ack.challan_id,
      acknowledged_by: userRows[0]?.username || req.user.username,
      acknowledged_at: new Date().toISOString(),
    });
  } catch (error) {
    await conn.rollback();
    console.error('[dc-ack] confirmation failed:', error);
    return res.status(500).json({ error: 'Unable to confirm DC acknowledgement.' });
  } finally {
    conn.release();
  }
};
