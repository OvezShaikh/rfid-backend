const db = require('../config/db');

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
}

exports.getDashboard = async (req, res) => {
  try {
    const today = new Date();
    const defaultStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const toDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const startDate = validDate(req.query.startDate) ? req.query.startDate : toDate(defaultStart);
    const endDate = validDate(req.query.endDate) ? req.query.endDate : toDate(today);
    if (startDate > endDate) return res.status(400).json({ error: 'startDate must be before or equal to endDate' });
    const start = `${startDate} 00:00:00`;
    const end = `${endDate} 23:59:59`;

    const [[dispatch]] = await db.query(`
      SELECT COUNT(DISTINCT dc.id) AS challans,
             COUNT(DISTINCT cs.set_id) AS sets
      FROM delivery_challans dc
      LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
      WHERE dc.created_at BETWEEN ? AND ?
    `, [start, end]);

    const [[returns]] = await db.query(`
      SELECT COUNT(*) AS sets_returned,
             AVG(TIMESTAMPDIFF(SECOND, dispatch_time, returned_at) / 3600.0) AS avg_turnaround_hours
      FROM containers
      WHERE status = 'returned' AND returned_at BETWEEN ? AND ?
        AND dispatch_time IS NOT NULL
    `, [start, end]);

    const [[outstanding]] = await db.query(`
      SELECT COUNT(*) AS outstanding_sets
      FROM containers
      WHERE status = 'dispatched'
    `);

    const [[exceptions]] = await db.query(
      'SELECT COUNT(*) AS exception_count FROM exceptions WHERE created_at BETWEEN ? AND ?',
      [start, end]
    );

    const [[overdue]] = await db.query(`
      SELECT COUNT(*) AS overdue_challans
      FROM delivery_challans
      WHERE status = 'dispatched' AND created_at < NOW() - INTERVAL 24 HOUR
        AND from_location_id <> to_location_id
    `);

    const [stockByLocation] = await db.query(`
      SELECT l.location_name, comp.type AS component_type, COUNT(comp.asset_id) AS quantity
      FROM components comp
      JOIN locations l ON l.id = comp.current_location_id
      GROUP BY l.id, l.location_name, comp.type
      ORDER BY l.location_name, comp.type
    `);

    const [dailyDispatch] = await db.query(`
      SELECT DATE(dc.created_at) AS day,
             COUNT(DISTINCT dc.id) AS challans,
             COUNT(DISTINCT cs.set_id) AS sets
      FROM delivery_challans dc
      LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
      WHERE dc.created_at BETWEEN ? AND ?
      GROUP BY DATE(dc.created_at)
      ORDER BY day
    `, [start, end]);

    const [customerSummary] = await db.query(`
      SELECT COALESCE(dest.location_name, 'Unassigned') AS customer,
             COUNT(DISTINCT dc.id) AS challans,
             COUNT(DISTINCT cs.set_id) AS sets
      FROM delivery_challans dc
      LEFT JOIN locations dest ON dest.id = dc.to_location_id
      LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
      WHERE dc.created_at BETWEEN ? AND ?
      GROUP BY dest.id, dest.location_name
      ORDER BY sets DESC, challans DESC
    `, [start, end]);

    const [recentChallans] = await db.query(`
      SELECT dc.challan_no, dc.vehicle_no, dc.status, dc.created_at,
             src.location_name AS from_location, dest.location_name AS to_location,
             COUNT(DISTINCT cs.set_id) AS sets
      FROM delivery_challans dc
      LEFT JOIN locations src ON src.id = dc.from_location_id
      LEFT JOIN locations dest ON dest.id = dc.to_location_id
      LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
      WHERE dc.created_at BETWEEN ? AND ?
      GROUP BY dc.id
      ORDER BY dc.created_at DESC
      LIMIT 20
    `, [start, end]);

    res.json({
      period: { startDate, endDate },
      kpis: {
        challans: Number(dispatch?.challans || 0),
        dispatchedSets: Number(dispatch?.sets || 0),
        returnedSets: Number(returns?.sets_returned || 0),
        outstandingSets: Number(outstanding?.outstanding_sets || 0),
        averageTurnaroundHours: Number(returns?.avg_turnaround_hours || 0),
        exceptions: Number(exceptions?.exception_count || 0),
        overdueChallans: Number(overdue?.overdue_challans || 0),
      },
      stockByLocation,
      dailyDispatch,
      customerSummary,
      recentChallans,
    });
  } catch (error) {
    console.error('[MIS] dashboard query failed:', error);
    res.status(500).json({ error: 'Unable to generate MIS dashboard' });
  }
};
