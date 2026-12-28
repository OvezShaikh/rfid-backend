const db = require('../config/db');
const historyController = require('./historyController');
const challanDocument = require('../services/challanDocument');
const { createAcknowledgement } = require('../services/challanAcknowledgement');
const smsService = require('../services/smsService');

// ─────────────────────────────────────────────────────────────────────
// Helper: fire-and-forget email for DC creation.
// Runs after the DC has already been committed and the response sent.
// Never throws — any failure is logged and swallowed.
// ─────────────────────────────────────────────────────────────────────
async function notifyDcCreated({ challanId, challanNo, toId, vehicleNo, driverName }) {
  try {
    await challanDocument.sendDcCreatedEmail({
      challanId,
      challanNo,
      toId,
      vehicleNo,
      driverName
    });
  } catch (err) {
    // DC is already committed; email/PDF failure must not affect dispatch.
    console.error('[email] dc_created failed:', err.message);
  }
}

// ── 1. CREATE CHALLAN (Manual or Auto) ──
exports.createChallan = async (req, res) => {
  console.info('[DC DEBUG] createChallan handler entered:', { method: req.method, path: req.originalUrl });
  const {
    challan_no, from_location_id, to_location_id,
    lr_no, vehicle_no, driver_name, driver_mob, set_ids,
  } = req.body;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const finalChallanNo = challan_no || `DC-${Date.now().toString().slice(-6)}`;

    // 1. Insert Header
    const [result] = await conn.query(
      `INSERT INTO delivery_challans
       (challan_no, from_location_id, to_location_id, lr_no, vehicle_no, driver_name, driver_mob, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'dispatched')`,
      [finalChallanNo, from_location_id, to_location_id, lr_no, vehicle_no, driver_name, driver_mob]
    );
    const challanId = result.insertId;

    // Create a unique QR acknowledgement token in the same DC transaction.
    await createAcknowledgement(conn, challanId);

    // 2. Insert Sets & Update Locations
    if (set_ids && set_ids.length > 0) {
      const values = set_ids.map((setId) => [challanId, setId]);
      await conn.query('INSERT INTO challan_sets (challan_id, set_id) VALUES ?', [values]);

      await conn.query(
        'UPDATE containers SET status = "dispatched", current_location_id = ?, dispatch_time = NOW() WHERE set_id IN (?)',
        [to_location_id, set_ids]
      );

      await conn.query(
        'UPDATE components SET current_location_id = ? WHERE set_id IN (?)',
        [to_location_id, set_ids]
      );

      const [components] = await conn.query('SELECT asset_id FROM components WHERE set_id IN (?)', [set_ids]);
      for (const comp of components) {
        await historyController.logHistory('DISPATCHED', comp.asset_id, {
          challan_no: finalChallanNo,
          location_id: to_location_id,
          note: 'Bulk dispatched via Challan',
        }, conn);
      }
    }

    await conn.commit();

    // ✅ Respond first — the caller gets an answer immediately
    res.status(201).json({ success: true, challan_id: challanId, challan_no: finalChallanNo });

    // ✅ Fire the email trigger AFTER the response — pure fire-and-forget.
    //    The helper's internal try/catch guarantees this never throws.
    notifyDcCreated({
      challanId,
      challanNo:   finalChallanNo,
      toId:        to_location_id,
      vehicleNo:   vehicle_no,
      driverName:  driver_name,
    });

    // SMS notification is independent of the existing email path and runs only after commit.
    console.info('[DC DEBUG] createChallan reached post-commit SMS section:', { challanId, dc_number: finalChallanNo });
    console.info('[SMS DEBUG] dc_created task started:', { challanId, dc_number: finalChallanNo });
    (async () => {
      try {
        // Reuse the authoritative challan snapshot used by the PDF so every
        // DC-created SMS placeholder is populated from the saved challan.
        const challanDetails = await challanDocument.getChallanDataById(challanId);
        const challanComponents = challanDetails.components || [];
        const smsResult = await smsService.notifyEvent('dc_created', {
          challan_id: challanId,
          from_location_id,
          to_location_id,
          dc_number: challanDetails.challan_no || finalChallanNo,
          vehicle_no: vehicle_no || '',
          driver_name: driver_name || '',
          driver_mob: driver_mob || '',
          from_location: challanDetails.from_name || String(from_location_id || ''),
          to_location: challanDetails.destination_location_name || String(to_location_id || ''),
          acknowledgement_url: challanDetails.acknowledgement_url || '',
          set_ids: (challanDetails.sets || []).map((set) => set.set_id).filter(Boolean).join(', ') || 'None',
          component_summary: challanComponents
            .filter((component) => Number(component.qty || 0) > 0)
            .map((component) => `${component.type}: ${Number(component.qty)}`)
            .join(', ') || 'No component details',
          component_count: challanComponents.reduce((total, component) => total + Number(component.qty || 0), 0),
          referenceType: 'delivery_challan',
          referenceId: challanId
        });
        console.info('[SMS DEBUG] dc_created notifyEvent returned:', {
          skipped: Boolean(smsResult?.skipped),
          reason: smsResult?.reason || null,
          recipient_count: smsResult?.recipients?.length ?? 0,
          statuses: (smsResult?.recipients || []).map((recipient) => recipient.status)
        });
        if (smsResult?.skipped) {
          console.info('[SMS] dc_created skipped:', smsResult.reason);
        }
      } catch (err) {
        console.error('[SMS] dc_created notification failed:', err.message);
      }
    })();
  } catch (err) {
    await conn.rollback();
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  } finally {
    conn.release();
  }
};

// ── 2. GET ALL CHALLANS ──  (unchanged)
exports.getAllChallans = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT dc.*,
        l1.location_name as from_name,
        l2.location_name as to_name_loc,
        COALESCE(cs.total_sets, 0) as total_sets,
        COALESCE(ack.status, 'pending') AS acknowledgement_status,
        ack.acknowledged_at,
        u.username AS acknowledged_by
      FROM delivery_challans dc
      LEFT JOIN locations l1 ON dc.from_location_id = l1.id
      LEFT JOIN locations l2 ON dc.to_location_id = l2.id
      LEFT JOIN (
        SELECT challan_id, COUNT(*) as total_sets
        FROM challan_sets
        GROUP BY challan_id
      ) cs ON dc.id = cs.challan_id
      LEFT JOIN challan_acknowledgements ack ON ack.challan_id = dc.id
      LEFT JOIN users u ON u.id = ack.acknowledged_by
      ORDER BY dc.created_at DESC
    `);
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
};

// ── 3. GET SINGLE CHALLAN DETAILS ──  (unchanged)
exports.getChallanById = async (req, res) => {
  try {
    const data = await challanDocument.getChallanDataById(req.params.id);
    res.json(data);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};

// Download the same server-generated PDF that is attached to DC-created emails.
exports.downloadChallanPdf = async (req, res) => {
  try {
    const { filename, content } = await challanDocument.generateChallanPdf(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
    res.setHeader('Content-Length', content.length);
    res.send(content);
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
};