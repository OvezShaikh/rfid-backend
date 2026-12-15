const db = require('../config/db');
const historyController = require('./historyController');

// ── 1. ASSEMBLE A NEW SET ──
exports.assembleSet = async (req, res) => {
  const { set_id, vehicle_type, asset_ids } = req.body;
  
  if (!set_id || !asset_ids || !Array.isArray(asset_ids)) {
    return res.status(400).json({ error: 'set_id and asset_ids array are required.' });
  }
  
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [existingSet] = await conn.query('SELECT id FROM containers WHERE set_id = ?', [set_id]);
    if (existingSet.length > 0) throw new Error(`Set ID ${set_id} already exists.`);

    const [assets] = await conn.query(
      'SELECT asset_id, type, status FROM components WHERE asset_id IN (?)',
      [asset_ids]
    );

    const unavailable = assets.filter(a => a.status !== 'available');
    if (unavailable.length > 0) throw new Error(`Assets not available: ${unavailable.map(a => a.asset_id).join(', ')}`);

    // Layer pads are non-RFID consumables: never include them in asset_ids.
    const requiredByVehicle = {
      Scooter: { Insert: 3, Pallet: 1, Sleeve: 1, Lid: 1, 'Layer Pad': 3 },
      Motorcycle: { Insert: 2, Pallet: 1, Sleeve: 1, Lid: 1, 'Layer Pad': 2 }
    };
    const requirements = requiredByVehicle[vehicle_type];
    if (!requirements) throw new Error('Invalid vehicle_type. Use Scooter or Motorcycle.');

    const counts = assets.reduce((acc, asset) => {
      acc[asset.type] = (acc[asset.type] || 0) + 1;
      return acc;
    }, {});
    const unexpectedLayerPads = (counts['Layer Pad'] || 0) > 0;
    if (unexpectedLayerPads) {
      throw new Error('Layer pads are automatically counted and must not be provided as RFID assets.');
    }

    const missing = Object.entries(requirements)
      .filter(([type, required]) => type !== 'Layer Pad' && (counts[type] || 0) !== required)
      .map(([type, required]) => `${type}: required ${required}, received ${counts[type] || 0}`);
    if (missing.length > 0) {
      throw new Error(`Cannot assemble ${vehicle_type} container. ${missing.join('; ')}.`);
    }

    // Layer pads are counted virtually from vehicle_type; they are not stored
    // in components and are not linked to the container.

    // Hardcoding location to 1 (Plant A) for now, or you can pass it in req.body
    const assemblyLocationId = req.body.location_id || 1; 

    // Create Container
    await conn.query(
      'INSERT INTO containers (set_id, vehicle_type, status, current_location_id) VALUES (?, ?, "assembled", ?)',
      [set_id, vehicle_type, assemblyLocationId]
    );

    // Link Components
    await conn.query(
      'UPDATE components SET set_id = ?, status = "in_use", current_location_id = ? WHERE asset_id IN (?)',
      [set_id, assemblyLocationId, asset_ids]
    );

    // ── LOG ASSEMBLY WITH LOCATION ──
    for (const asset of assets) {
      await historyController.logHistory('ASSEMBLED', asset.asset_id, { 
        set_id, 
        vehicle_type,
        location_id: assemblyLocationId // <-- ADDED LOCATION
      }, conn); 
    }

    await conn.commit();
    res.status(201).json({ success: true, message: `Set ${set_id} assembled successfully.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
};


// ── 2. GET ALL SETS (Only active ones) ──
// Expected return is calculated from completed trips to the same destination.
// Audit logs are component-level, so events are de-duplicated per set and scan cycle.
const parseAuditDetails = (value) => {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};

const getCompletedTripAverages = async () => {
  const [auditRows] = await db.query(`
    SELECT action_type, details, created_at
    FROM audit_logs
    WHERE action_type IN ('DISPATCHED', 'RETURNED', 'DISASSEMBLED')
    ORDER BY created_at ASC
  `);

  const eventsBySet = new Map();

  for (const row of auditRows) {
    const details = parseAuditDetails(row.details);
    const setId = details.set_id;
    if (!setId) continue;

    let kind = null;
    if (row.action_type === 'DISPATCHED') {
      kind = 'dispatch';
    } else if (row.action_type === 'RETURNED') {
      kind = 'return';
    } else if (
      row.action_type === 'DISASSEMBLED' &&
      typeof details.note === 'string' &&
      details.note.toLowerCase().includes('auto-disassembled')
    ) {
      // Hub returns are sometimes recorded as auto-disassembly because the
      // components are unlinked before a RETURNED audit event can be written.
      kind = 'return';
    }
    if (!kind) continue;

    const timestamp = new Date(row.created_at).getTime();
    if (!Number.isFinite(timestamp)) continue;

    if (!eventsBySet.has(String(setId))) eventsBySet.set(String(setId), []);
    eventsBySet.get(String(setId)).push({
      kind,
      timestamp,
      destinationId: Number(details.location_id)
    });
  }

  const durationsByDestination = new Map();

  for (const events of eventsBySet.values()) {
    events.sort((a, b) => a.timestamp - b.timestamp);

    // One scan writes one audit row per component. Collapse rows from the
    // same set/action batch so a 25-component set counts as one trip.
    const cycles = [];
    for (const event of events) {
      const previous = cycles[cycles.length - 1];
      if (
        previous &&
        previous.kind === event.kind &&
        event.timestamp - previous.timestamp <= 30000
      ) {
        continue;
      }
      cycles.push(event);
    }

    let pendingDispatch = null;
    for (const event of cycles) {
      if (event.kind === 'dispatch') {
        pendingDispatch = event;
      } else if (event.kind === 'return' && pendingDispatch) {
        const durationHours = (event.timestamp - pendingDispatch.timestamp) / 3600000;
        const destinationId = pendingDispatch.destinationId;

        if (
          durationHours > 0 &&
          durationHours <= 2160 &&
          Number.isFinite(destinationId) &&
          destinationId > 0
        ) {
          if (!durationsByDestination.has(destinationId)) {
            durationsByDestination.set(destinationId, []);
          }
          durationsByDestination.get(destinationId).push({
            timestamp: event.timestamp,
            durationHours
          });
        }
        pendingDispatch = null;
      }
    }
  }

  // Use the latest 10 completed trips for each destination.
  const averages = new Map();
  for (const [destinationId, trips] of durationsByDestination.entries()) {
    const recentTrips = trips
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-10);
    const averageHours =
      recentTrips.reduce((sum, trip) => sum + trip.durationHours, 0) /
      recentTrips.length;
    averages.set(destinationId, averageHours);
  }

  return averages;
};

exports.getContainers = async (req, res) => {
  try {
    const [rows] = await db.query(`
      SELECT
        c.*,
        COUNT(CASE WHEN LOWER(TRIM(comp.type)) <> 'layer pad' THEN comp.id END) as component_count,
        CASE c.vehicle_type
          WHEN 'Motorcycle' THEN 2
          WHEN 'Scooter' THEN 3
          ELSE 0
        END as layer_pad_count
      FROM containers c
      LEFT JOIN components comp ON c.set_id = comp.set_id
      WHERE c.status NOT IN ('disassembled', 'returned')
      GROUP BY c.id
      ORDER BY c.created_at DESC
    `);

    const dispatchedRows = rows.filter(
      row => ['dispatched', 'received'].includes(row.status) && row.dispatch_time
    );

    if (dispatchedRows.length > 0) {
      const [locations] = await db.query(
        'SELECT id, location_name FROM locations'
      );
      const knownLocationIds = new Set(locations.map(location => Number(location.id)));
      const averages = await getCompletedTripAverages();

      for (const row of dispatchedRows) {
        const destinationId = Number(row.current_location_id);
        const dispatchTimestamp = new Date(row.dispatch_time).getTime();
        if (!Number.isFinite(dispatchTimestamp)) continue;

        // Unknown/new destinations and destinations without completed history
        // use the agreed 72-hour initial-trip fallback.
        const learnedHours =
          knownLocationIds.has(destinationId) && averages.has(destinationId)
            ? averages.get(destinationId)
            : 72;

        row.expected_return = new Date(
          dispatchTimestamp + learnedHours * 60 * 60 * 1000
        ).toISOString();
        row.expected_return_hours = Number(learnedHours.toFixed(2));
      }
    }

    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── 3. GET SINGLE SET WITH COMPONENTS ──
exports.getContainerById = async (req, res) => {
  try {
    const [set] = await db.query('SELECT * FROM containers WHERE set_id = ?', [req.params.setId]);
    if (set.length === 0) return res.status(404).json({ error: 'Set not found' });

    // Return only RFID-tracked components. Legacy Layer Pad rows, if any,
    // are not part of the set's scan recipe or component count.
    const [components] = await db.query(
      "SELECT id, asset_id, type, status, rfid_tag_id FROM components WHERE set_id = ? AND LOWER(TRIM(type)) <> 'layer pad'",
      [req.params.setId]
    );
    const layerPadCount = set[0].vehicle_type === 'Motorcycle' ? 2 :
      set[0].vehicle_type === 'Scooter' ? 3 : 0;

    res.json({
      ...set[0],
      components,
      component_count: components.length,
      layer_pad_count: layerPadCount,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// ── 4. DISASSEMBLE SET (Archive) ──
exports.disassembleSet = async (req, res) => {
  const { setId } = req.params;
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();

    const [set] = await conn.query('SELECT current_location_id FROM containers WHERE set_id = ?', [setId]);
    if (set.length === 0) throw new Error('Set not found');
    const currentLocationId = set[0].current_location_id;

    // Get components before unlinking them
    const [components] = await conn.query('SELECT asset_id FROM components WHERE set_id = ?', [setId]);

    // Unlink components (keep this exactly as it was)
    await conn.query('UPDATE components SET set_id = NULL, status = "available" WHERE set_id = ?', [setId]);

    // ✅ THE FIX: Instead of deleting, just mark it as disassembled
    await conn.query('UPDATE containers SET status = "disassembled" WHERE set_id = ?', [setId]);

    // ── LOG DISASSEMBLY WITH LOCATION ──
    for (const comp of components) {
      await historyController.logHistory('DISASSEMBLED', comp.asset_id, { 
        set_id: setId,
        location_id: currentLocationId 
      }, conn);
    }

    await conn.commit();
    res.json({ message: `Set ${setId} disassembled successfully.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
};
