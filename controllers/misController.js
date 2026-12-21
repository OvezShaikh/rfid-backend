const db = require('../config/db');
const { buildWorkbook } = require('../services/misReportService');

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
             COUNT(cs.set_id) AS sets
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
      SELECT l.id AS location_id, l.location_name, comp.type AS component_type, COUNT(comp.asset_id) AS quantity
      FROM components comp
      JOIN locations l ON l.id = comp.current_location_id
      GROUP BY l.id, l.location_name, comp.type
      ORDER BY l.location_name, comp.type
    `);

 
    // Component Structure: physical RFID stock plus audited component movements.
    // Layer Pads are virtual consumables, calculated once per set by vehicle type.
    const [locationRows] = await db.query('SELECT id, location_name FROM locations ORDER BY location_name');
    const [dcByLocation] = await db.query(`
      SELECT from_location_id AS location_id, COUNT(DISTINCT id) AS dc_generated
      FROM delivery_challans WHERE created_at BETWEEN ? AND ? GROUP BY from_location_id
    `, [start, end]);
    const [componentMovementRows] = await db.query(`
      SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(al.details, '$.moved_from_location_id')) AS UNSIGNED) AS from_location_id,
             CAST(JSON_UNQUOTE(JSON_EXTRACT(al.details, '$.location_id')) AS UNSIGNED) AS to_location_id,
             comp.type AS component_type, al.action_type, COUNT(DISTINCT al.id) AS quantity
      FROM audit_logs al JOIN components comp ON comp.asset_id = al.entity_id
      WHERE al.action_type IN ('DISPATCHED', 'RETURNED') AND al.created_at BETWEEN ? AND ?
      GROUP BY from_location_id, to_location_id, comp.type, al.action_type
    `, [start, end]);
    const [layerPadMovementRows] = await db.query(`
      SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(al.details, '$.moved_from_location_id')) AS UNSIGNED) AS from_location_id,
             CAST(JSON_UNQUOTE(JSON_EXTRACT(al.details, '$.location_id')) AS UNSIGNED) AS to_location_id,
             c.vehicle_type, al.action_type,
             COUNT(DISTINCT JSON_UNQUOTE(JSON_EXTRACT(al.details, '$.set_id'))) AS sets
      FROM audit_logs al JOIN containers c ON c.set_id = JSON_UNQUOTE(JSON_EXTRACT(al.details, '$.set_id'))
      WHERE al.action_type IN ('DISPATCHED', 'RETURNED') AND al.created_at BETWEEN ? AND ?
      GROUP BY from_location_id, to_location_id, c.vehicle_type, al.action_type
    `, [start, end]);
    const [layerPadStockRows] = await db.query(`
      SELECT current_location_id AS location_id, vehicle_type, COUNT(DISTINCT set_id) AS sets
      FROM containers WHERE status = 'dispatched' GROUP BY current_location_id, vehicle_type
    `);
    const structureByLocation = new Map(locationRows.map(row => [Number(row.id), {
      location_id: Number(row.id), location_name: row.location_name, dc_generated: 0, components: new Map(),
    }]));
    const ensureComponent = (locationId, componentType) => {
      const location = structureByLocation.get(Number(locationId));
      if (!location || !componentType) return null;
      if (!location.components.has(componentType)) location.components.set(componentType, {
        component_type: componentType, inward: 0, outward: 0, stock: 0,
      });
      return location.components.get(componentType);
    };
    dcByLocation.forEach(row => {
      const location = structureByLocation.get(Number(row.location_id));
      if (location) location.dc_generated = Number(row.dc_generated || 0);
    });
    stockByLocation.forEach(row => {
      const component = ensureComponent(row.location_id, row.component_type);
      if (component) component.stock = Number(row.quantity || 0);
    });
    componentMovementRows.forEach(row => {
      const quantity = Number(row.quantity || 0);
      const from = ensureComponent(row.from_location_id, row.component_type);
      const to = ensureComponent(row.to_location_id, row.component_type);
      if (from) from.outward += quantity;
      if (to) to.inward += quantity;
    });
    const padsPerVehicle = { motorcycle: 2, scooter: 3 };
    layerPadMovementRows.forEach(row => {
      const multiplier = padsPerVehicle[String(row.vehicle_type || '').trim().toLowerCase()] || 0;
      if (!multiplier) return;
      const quantity = Number(row.sets || 0) * multiplier;
      const from = ensureComponent(row.from_location_id, 'Layer Pad');
      const to = ensureComponent(row.to_location_id, 'Layer Pad');
      if (from) from.outward += quantity;
      if (to) to.inward += quantity;
    });
    layerPadStockRows.forEach(row => {
      const multiplier = padsPerVehicle[String(row.vehicle_type || '').trim().toLowerCase()] || 0;
      const component = ensureComponent(row.location_id, 'Layer Pad');
      if (component) component.stock += Number(row.sets || 0) * multiplier;
    });
    const componentOrder = ['Pallet', 'Insert', 'Sleeve', 'Lid', 'Layer Pad'];
    const componentStructure = [...structureByLocation.values()].map(location => ({
      ...location,
      components: [...location.components.values()].sort((a, b) => {
        const ai = componentOrder.indexOf(a.component_type), bi = componentOrder.indexOf(b.component_type);
        return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.component_type.localeCompare(b.component_type);
      }),
    }));
    const componentStructureTotals = componentStructure.reduce((totals, location) => {
      totals.dcGenerated += Number(location.dc_generated || 0);
      location.components.forEach(component => {
        totals.inward += Number(component.inward || 0);
        totals.outward += Number(component.outward || 0);
        totals.stock += Number(component.stock || 0);
      });
      return totals;
    }, { dcGenerated: 0, inward: 0, outward: 0, stock: 0 });
    const componentStockSummary = new Map();
    componentStructure.forEach(location => location.components.forEach(component => {
      if (component.component_type !== 'Layer Pad') componentStockSummary.set(component.component_type,
        (componentStockSummary.get(component.component_type) || 0) + Number(component.stock || 0));
    }));
    const stockByComponent = [...componentStockSummary.entries()].map(([component_type, quantity]) => ({ component_type, quantity }));

    const [dailyDispatch] = await db.query(`
      SELECT DATE(dc.created_at) AS day,
             COUNT(DISTINCT dc.id) AS challans,
             COUNT(cs.set_id) AS sets
      FROM delivery_challans dc
      LEFT JOIN challan_sets cs ON cs.challan_id = dc.id
      WHERE dc.created_at BETWEEN ? AND ?
      GROUP BY DATE(dc.created_at)
      ORDER BY day
    `, [start, end]);

    const [customerSummary] = await db.query(`
      SELECT COALESCE(dest.location_name, 'Unassigned') AS customer,
             COUNT(DISTINCT dc.id) AS challans,
             COUNT(cs.set_id) AS sets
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
      componentStructure,
      componentStructureTotals,
      stockByComponent,
      dailyDispatch,
      customerSummary,
      recentChallans,
    });
  } catch (error) {
    console.error('[MIS] dashboard query failed:', error);
    res.status(500).json({ error: 'Unable to generate MIS dashboard' });
  }
};


exports.getWorkbook = async (req, res) => {
  try {
    const hasCustomRange = req.query.startDate !== undefined || req.query.endDate !== undefined;
    const period = hasCustomRange ? 'custom' : String(req.query.period || 'daily').toLowerCase();
    if (!hasCustomRange && !['daily', 'week', 'month', 'year'].includes(period)) {
      return res.status(400).json({ error: 'period must be daily, week, month, or year' });
    }
    if (hasCustomRange && (!validDate(req.query.startDate) || !validDate(req.query.endDate) || req.query.startDate > req.query.endDate)) {
      return res.status(400).json({ error: 'startDate and endDate must be valid YYYY-MM-DD dates, with startDate before or equal to endDate' });
    }

    let referenceDate = new Date();
    if (req.query.date !== undefined) {
      if (!validDate(req.query.date)) {
        return res.status(400).json({ error: 'date must use YYYY-MM-DD format' });
      }
      referenceDate = new Date(String(req.query.date) + 'T12:00:00');
      if (Number.isNaN(referenceDate.getTime())) {
        return res.status(400).json({ error: 'Invalid report date' });
      }
    }

    const customRange = hasCustomRange ? {
      start: new Date(String(req.query.startDate) + 'T00:00:00'),
      end: new Date(String(req.query.endDate) + 'T23:59:59'),
    } : null;
    const report = await buildWorkbook(period, referenceDate, customRange);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="UnoTrace-MIS-' + period + '.xlsx"');
    res.setHeader('Content-Length', report.buffer.length);
    return res.send(report.buffer);
  } catch (error) {
    console.error('[MIS] workbook generation failed:', error);
    return res.status(500).json({ error: 'Unable to generate MIS workbook' });
  }
};
