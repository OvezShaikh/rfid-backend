const db = require('../config/db');
const challanDocument = require('../services/challanDocument');
const smsService = require('../services/smsService');
const emailTrigger = require('../services/emailTrigger');

exports.getByToken = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT ack.challan_id,
             ack.status AS acknowledgement_status,
             ack.acknowledged_at,
             u.username AS acknowledged_by
      FROM challan_acknowledgements ack
      LEFT JOIN users u ON u.id = ack.acknowledged_by
      WHERE ack.token = ? LIMIT 1
    `, [req.params.token]);

    if (!rows.length) {
      return res.status(404).json({ error: 'This DC acknowledgement link is invalid.' });
    }

    // Reuse the existing challan document service so the acknowledgement page
    // shows the same set and component quantities as the official DC/PDF.
    const challan = await challanDocument.getChallanDataById(rows[0].challan_id);

    return res.json({
      ...challan,
      from_location: challan.from_name || '-',
      to_location: challan.destination_location_name || '-',
      dispatch_status: challan.status || '-',
      acknowledgement_status: rows[0].acknowledgement_status,
      acknowledged_at: rows[0].acknowledged_at,
      acknowledged_by: rows[0].acknowledged_by,
    });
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
    // SMS notification runs after the acknowledgement transaction commits; it cannot undo the acknowledgement.
    try {
      const [dcRows] = await db.query(
        `SELECT dc.id AS challan_id, dc.from_location_id, dc.to_location_id, dc.challan_no AS dc_number, dc.vehicle_no, dc.driver_name, dc.driver_mob,
                l1.location_name AS from_location, l2.location_name AS to_location,
                ((SELECT COUNT(*) FROM components comp JOIN challan_sets cs ON cs.set_id = comp.set_id WHERE cs.challan_id = dc.id) +
                 (SELECT COUNT(*) FROM challan_loose_components clc WHERE clc.challan_id = dc.id)) AS item_count
         FROM delivery_challans dc
         LEFT JOIN locations l1 ON l1.id = dc.from_location_id
         LEFT JOIN locations l2 ON l2.id = dc.to_location_id
         WHERE dc.id = ? LIMIT 1`, [ack.challan_id]
      );
      if (dcRows.length) {
        const dc = dcRows[0];
        const notificationContext = {
          ...dc,
          location_id: dc.from_location_id,
          acknowledged_by: userRows[0]?.username || req.user.username,
          received_at: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
        };
        // Use the existing DC Received template. Restrict the new email to the
        // dispatch/origin location's groups plus explicitly opted-in contacts.
        try {
          await emailTrigger.trigger('dc_received', notificationContext, { locationOnlyRecipients: true });
        } catch (emailError) {
          console.error('[email] dc_received notification failed:', emailError.message);
        }
        await smsService.notifyEvent('dc_acknowledged', notificationContext);
      }
    } catch (smsError) {
      console.error('[SMS] dc_acknowledged notification failed:', smsError.message);
    }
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
