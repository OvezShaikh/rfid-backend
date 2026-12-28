const db = require('../config/db');
const historyController = require('./historyController');
const challanDocument = require('../services/challanDocument');
const smsService = require('../services/smsService');

const STRICT_CORE = false; // true = refuse to form a set if Pallet, Sleeve or Lid is missing

// ── 1. DISPATCH SCAN (Moving from Plant to Customer) ──
exports.dispatchScan = async (req, res) => {
    const { set_id, scanned_rfid_tags, vehicle_type = 'Motorcycle', destination_location_id = 5 } = req.body;

    if (!scanned_rfid_tags || scanned_rfid_tags.length === 0) {
        return res.status(400).json({ error: 'No tags scanned' });
    }

    try {
        const uniqueTags = [...new Set(scanned_rfid_tags)];
        const [components] = await db.query('SELECT * FROM components WHERE rfid_tag_id IN (?)', [uniqueTags]);

        if (components.length !== uniqueTags.length) {
            return res.status(400).json({ success: false, message: 'One or more scanned tags are not registered.' });
        }

        const [existingSets] = await db.query('SELECT * FROM containers WHERE set_id = ?', [set_id]);
        let isNewSet = false;
        let originLocationId = 1; // Default to Plant A if new

        if (existingSets.length === 0) {
            // ── AUTO-CREATE SET AT GATE ──
            isNewSet = true;
            const typesScanned = components.map(c => c.type);
            const hasCoreParts = ['Pallet', 'Sleeve', 'Lid'].every(t => typesScanned.includes(t));

            if (!hasCoreParts) {
                return res.status(400).json({ success: false, message: 'Cannot auto-create set. Scan must include at least 1 Pallet, 1 Sleeve, and 1 Lid.' });
            }

            const unavailable = components.filter(c => c.status !== 'available');
            if (unavailable.length > 0) {
                return res.status(400).json({ success: false, message: `Some components are already in use: ${unavailable.map(c => c.asset_id).join(', ')}` });
            }

            // Create container directly at the DESTINATION location
            await db.query(
                'INSERT INTO containers (set_id, vehicle_type, status, current_location_id, dispatch_time) VALUES (?, ?, "dispatched", ?, NOW())',
                [set_id, vehicle_type, destination_location_id]
            );

            // Link components and move them to DESTINATION
            const assetIds = components.map(c => c.asset_id);
            await db.query(
                'UPDATE components SET set_id = ?, status = "in_use", current_location_id = ? WHERE asset_id IN (?)',
                [set_id, destination_location_id, assetIds]
            );

        } else {
            // ── EXISTING SET VALIDATION ──
            const existingSet = existingSets[0];
            originLocationId = existingSet.current_location_id; // Log where it was dispatched FROM

            const invalidComponents = components.filter(c => c.set_id !== set_id);
            if (invalidComponents.length > 0) {
                return res.status(400).json({ success: false, message: `Wrong parts scanned: ${invalidComponents.map(c => c.asset_id).join(', ')}` });
            }

            if (existingSet.status === 'dispatched') {
                return res.status(400).json({ success: false, message: `Set ${set_id} is already dispatched.` });
            }

            // Update container to DESTINATION
            await db.query(
                'UPDATE containers SET status = "dispatched", dispatch_time = NOW(), current_location_id = ? WHERE set_id = ?', 
                [destination_location_id, set_id]
            );
            
            // Move components to DESTINATION
            await db.query(
                'UPDATE components SET current_location_id = ? WHERE set_id = ?', 
                [destination_location_id, set_id]
            );
        }

        // ── LOG HISTORY WITH LOCATION TRACKING ──
        for (const comp of components) {
            await historyController.logHistory('DISPATCHED', comp.asset_id, { 
                set_id,
                moved_from_location_id: originLocationId,
                location_id: destination_location_id,
                note: isNewSet ? 'Auto-assembled at dispatch gate' : 'Standard dispatch'
            });
        }

        // Notify opted-in destination contacts after the dispatch has completed.
        void notifyHandheldMovement({
            eventKey: 'component_dispatch',
            components,
            setIds: [set_id],
            fromId: originLocationId,
            toId: destination_location_id,
            locationId: destination_location_id
        });

        res.json({ 
            success: true, 
            message: `${components.length} components matched. ${isNewSet ? 'Set auto-assembled and dispatched' : 'Dispatch confirmed'}.` 
        });

    } catch (error) {
        res.status(500).json({ error: error.message });
    }
};

// ── 2. RECEIVE SCAN (Customer receives the set) ──
exports.receiveScan = async (req, res) => {
    const { set_id, scanned_rfid_tags } = req.body;
    
    try {
        const [sets] = await db.query('SELECT * FROM containers WHERE set_id = ?', [set_id]);
        if (sets.length === 0) return res.status(404).json({ error: 'Set not found' });
        
        const set = sets[0];
        if (set.status !== 'dispatched') {
            return res.status(400).json({ error: `Cannot receive. Set status is currently: ${set.status}` });
        }

        // Update to received
        await db.query('UPDATE containers SET status = "received", received_at = NOW() WHERE set_id = ?', [set_id]);
        
        // Log history
        const [components] = await db.query('SELECT asset_id, set_id, type FROM components WHERE set_id = ?', [set_id]);
        for (const comp of components) {
            await historyController.logHistory('RECEIVED', comp.asset_id, { 
                set_id,
                location_id: set.current_location_id // It stays at the customer location
            });
        }

        void notifyHandheldMovement({
            eventKey: 'component_received',
            components,
            setIds: [set_id],
            toId: set.current_location_id,
            locationId: set.current_location_id
        });

        res.json({ success: true, message: `Set ${set_id} successfully received by customer.` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

// ── 3. RETURN SCAN (Empty set returns to Hub) ──
exports.returnScan = async (req, res) => {
    const { set_id, scanned_rfid_tags, return_location_id = 1 } = req.body; 
    const conn = await db.getConnection();
    
    try {
        await conn.beginTransaction();

        const [sets] = await conn.query('SELECT * FROM containers WHERE set_id = ?', [set_id]);
        if (sets.length === 0) throw new Error('Set not found');
        
        const set = sets[0];
        if (set.status === 'returned' || set.status === 'assembled') {
            throw new Error(`Cannot return. Set status is currently: ${set.status}`);
        }

        const originLocationId = set.current_location_id;

        // Snapshot membership before any unlinking. Once set_id is cleared these
        // rows can no longer be queried by this container ID.
        const [setComponents] = await conn.query(
            'SELECT asset_id, set_id, type FROM components WHERE set_id = ?',
            [set_id]
        );
        if (setComponents.length === 0) {
            throw new Error(`No components are currently linked to set ${set_id}.`);
        }

        const [locationRows] = await conn.query(
            'SELECT location_name, is_disassembly_hub FROM locations WHERE id = ?',
            [return_location_id]
        );
        if (locationRows.length === 0) {
            throw new Error(`Return location ${return_location_id} was not found.`);
        }
        const returnLocation = locationRows[0];
        const isDisassemblyHub = Number(returnLocation.is_disassembly_hub) === 1;

        // Update the container's return state and confirmed return location.
        await conn.query(
            'UPDATE containers SET status = "returned", returned_at = NOW(), current_location_id = ? WHERE set_id = ?',
            [return_location_id, set_id]
        );

        if (isDisassemblyHub) {
            // Log against the saved membership before releasing the components.
            for (const comp of setComponents) {
                await historyController.logHistory('DISASSEMBLED', comp.asset_id, {
                    set_id,
                    location_id: return_location_id,
                    note: `Auto-disassembled at ${returnLocation.location_name}`
                }, conn);
            }

            await conn.query(
                'UPDATE components SET current_location_id = ?, set_id = NULL, status = "available" WHERE set_id = ?',
                [return_location_id, set_id]
            );
        } else {
            // Non-hub returns remain assembled and linked to their container.
            await conn.query(
                'UPDATE components SET current_location_id = ? WHERE set_id = ?',
                [return_location_id, set_id]
            );
        }

        // Always record RETURNED using the pre-update membership snapshot.
        for (const comp of setComponents) {
            await historyController.logHistory('RETURNED', comp.asset_id, {
                set_id: comp.set_id,
                moved_from_location_id: originLocationId,
                location_id: return_location_id
            }, conn);
        }

        await conn.commit();
        void notifyHandheldMovement({
            eventKey: 'component_returned',
            components: setComponents,
            setIds: [set_id],
            fromId: originLocationId,
            toId: return_location_id,
            locationId: return_location_id
        });
        res.json({ success: true, message: `Set ${set_id} successfully returned to hub.` });
    } catch (err) {
        await conn.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        conn.release();
    }
};

// Fire-and-forget notification for DCs generated by the unified RFID scan.
// This runs only after the scan transaction has committed.
async function notifyScanDcCreated({ challanId, challanNo, toId, vehicleNo, driverName }) {
    try {
        await challanDocument.sendDcCreatedEmail({
            challanId,
            challanNo,
            toId,
            vehicleNo,
            driverName
        });
    } catch (err) {
        // A mail/PDF failure must never roll back a committed dispatch.
        console.error('[email] scan dc_created failed:', err.message);
    }
}


// Fire-and-forget DC-created SMS for the unified RFID dispatch flow.
// Reuses the existing acknowledgement URL and opted-in dc_created contacts.
async function notifyScanDcCreatedSms({ challanId, challanNo, fromId, toId, vehicleNo, driverName }) {
    try {
        const [locationRows] = await db.query(
            'SELECT id, location_name FROM locations WHERE id IN (?, ?)',
            [fromId, toId]
        );
        const locationNames = new Map(locationRows.map((row) => [Number(row.id), row.location_name]));
        const challanDetails = await challanDocument.getChallanDataById(challanId);
        const result = await smsService.notifyEvent('dc_created', {
            challan_id: challanId,
            from_location_id: fromId,
            to_location_id: toId,
            dc_number: challanNo || '',
            vehicle_no: vehicleNo || '',
            driver_name: driverName || '',
            driver_mob: '',
            from_location: locationNames.get(Number(fromId)) || String(fromId || ''),
            to_location: locationNames.get(Number(toId)) || String(toId || ''),
            acknowledgement_url: challanDetails.acknowledgement_url || '',
            // Use the same challan snapshot as the PDF/email so SMS details match the DC.
            set_ids: (challanDetails.sets || []).map((set) => set.set_id).filter(Boolean).join(', ') || 'None',
            component_summary: (challanDetails.components || [])
                .filter((component) => Number(component.qty || 0) > 0)
                .map((component) => `${component.type}: ${Number(component.qty)}`)
                .join(', ') || 'No component details',
            component_count: (challanDetails.components || [])
                .reduce((total, component) => total + Number(component.qty || 0), 0)
        });
        if (result?.skipped) {
            console.info('[SMS] scan dc_created skipped:', result.reason);
        }
    } catch (err) {
        // SMS failures must never undo or fail a committed RFID dispatch.
        console.error('[SMS] scan dc_created notification failed:', err.message);
    }
}


// Handheld movement SMS is sent only after the RFID transaction commits.
// The payload is built from scanned RFID component rows; non-RFID layer pads are excluded.
async function notifyHandheldMovement({ eventKey, components = [], setIds = [], challanId = null, challanNo = null, fromId = null, toId = null, locationId = null }) {
    try {
        const locationIds = [...new Set([fromId, toId].filter((id) => id !== null && id !== undefined))];
        let locationNames = new Map();
        if (locationIds.length) {
            const [rows] = await db.query('SELECT id, location_name FROM locations WHERE id IN (?)', [locationIds]);
            locationNames = new Map(rows.map((row) => [String(row.id), row.location_name]));
        }
        const counts = components.reduce((acc, component) => {
            const type = String(component.type || 'Component').trim();
            acc[type] = (acc[type] || 0) + 1;
            return acc;
        }, {});
        const componentSummary = Object.entries(counts).map(([type, count]) => `${type}: ${count}`).join(', ') || 'No RFID component details';
        const effectiveSetIds = [...new Set([
            ...setIds,
            ...components.map((component) => component.set_id).filter(Boolean)
        ])];
        await smsService.notifyEvent(eventKey, {
            challan_id: challanId,
            dc_number: challanNo || '',
            set_ids: effectiveSetIds.length ? effectiveSetIds.join(', ') : 'Loose components',
            component_summary: componentSummary,
            component_count: components.length,
            from_location: locationNames.get(String(fromId)) || '',
            to_location: locationNames.get(String(toId)) || '',
            location_id: locationId || toId || null,
            location_ids: locationIds,
            from_location_id: fromId || null,
            to_location_id: toId || null,
            referenceType: 'handheld_scan',
            referenceId: challanId || null
        });
    } catch (err) {
        // SMS failures must never undo or fail a completed RFID movement.
        console.error('[SMS] handheld movement notification failed:', err.message);
    }
}

// ── UNIFIED SCAN (Handles Loose Assets, Single Sets, and Bulk Trucks) ──
exports.unifiedScan = async (req, res) => {
    const { 
        scanned_rfid_tags,
        source_location_id = 2, // ✅ Defaults to 2 (Minda Plant) if not sent
        destination_location_id = 5, 
        vehicle_no = 'NA', 
        driver_name = 'NA',
        action = 'dispatch', 
        vehicle_type: forcedVehicle = null,
        operator_id = 1 
    } = req.body;

    if (!scanned_rfid_tags || scanned_rfid_tags.length === 0) {
        return res.status(400).json({ error: 'No tags scanned' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const uniqueTags = [...new Set(scanned_rfid_tags)];
        const [components] = await conn.query(
            "SELECT asset_id, rfid_tag_id, set_id, type, status FROM components WHERE rfid_tag_id IN (?) AND LOWER(TRIM(type)) <> 'layer pad'",
            [uniqueTags]
        );

        if (components.length === 0) throw new Error('No registered components found for the scanned tags.');

        // ✅ LOG EVERY SINGLE TAG SCAN
        for (const tag of uniqueTags) {
            await conn.query(
                'INSERT INTO scan_logs (tag_id, action_type, vehicle_no, location_id, operator_id) VALUES (?, ?, ?, ?, ?)',
                [tag, action.toUpperCase(), vehicle_no, destination_location_id, operator_id]
            );
        }

        const setIds = [...new Set(components.filter(c => c.set_id).map(c => c.set_id))];
        const looseComponents = components.filter(c => !c.set_id);

        let challanNo = null;
        let setsDispatched = [];

        // Dispatch is handled as one atomic operation so every scanned item belongs
        // to exactly one DC, whether it remains loose or is part of a set.
        if (action === 'dispatch') {
            if (components.length !== uniqueTags.length) {
                const foundTags = new Set(components.map(comp => comp.rfid_tag_id));
                const missingTags = uniqueTags.filter(tag => !foundTags.has(tag));
                throw new Error(`Unregistered or unsupported scanned tag(s): ${missingTags.join(', ')}`);
            }

            const unavailableLoose = looseComponents.filter(
                comp => String(comp.status || '').trim().toLowerCase() !== 'available'
            );
            if (unavailableLoose.length > 0) {
                throw new Error(`Loose component(s) are not available for dispatch: ${unavailableLoose.map(comp => comp.asset_id).join(', ')}`);
            }

            const existingSetIds = [...setIds];

            // A scanned set must be valid for dispatch. Never silently reinterpret
            // an invalid set's components as loose stock.
            if (existingSetIds.length > 0) {
                const [validSets] = await conn.query(
                    'SELECT set_id, vehicle_type FROM containers WHERE set_id IN (?) AND status = ?',
                    [existingSetIds, 'assembled']
                );
                if (validSets.length !== existingSetIds.length) {
                    const validIds = new Set(validSets.map(row => row.set_id));
                    const invalidIds = existingSetIds.filter(id => !validIds.has(id));
                    throw new Error(`Cannot dispatch invalid or non-assembled set(s): ${invalidIds.join(', ')}. Check their container status first.`);
                }

                const [allSetComponents] = await conn.query(
                    'SELECT set_id, rfid_tag_id, type FROM components WHERE set_id IN (?)',
                    [existingSetIds]
                );
                const componentMap = allSetComponents.reduce((map, row) => {
                    (map[row.set_id] ||= []).push(row);
                    return map;
                }, {});
                for (const setId of existingSetIds) {
                    const tracked = (componentMap[setId] || []).filter(
                        row => String(row.type || '').trim().toLowerCase() !== 'layer pad'
                    );
                    const missing = tracked.filter(row => !uniqueTags.includes(row.rfid_tag_id));
                    if (missing.length) {
                        const missingTypes = missing.map(row => row.type).join(', ');
                        const excId = 'EXC-' + Math.floor(1000 + Math.random() * 9000);
                        await conn.query(
                            'INSERT INTO exceptions (exception_id, set_id, reason, status, owner_role) VALUES (?, ?, ?, ?, ?)',
                            [excId, setId, `Gate scan incomplete. Missing: ${missingTypes}`, 'open', 'supervisor']
                        );
                        await conn.query(
                            'INSERT INTO audit_logs (action_type, entity_id, user_id, details) VALUES (?, ?, ?, ?)',
                            ['INCOMPLETE_DISPATCH', setId, operator_id, JSON.stringify({ message: `Set missing: ${missingTypes}`, exception_id: excId })]
                        );
                        throw new Error(`Incomplete Set ${setId}. Missing: ${missingTypes}. Exception ${excId} generated.`);
                    }
                }
            }

            const INSERTS_PER = { Motorcycle: 2, Scooter: 3 };
            const LAYER_PADS_PER = { Motorcycle: 2, Scooter: 3 };
            const forced = req.body.vehicle_type || forcedVehicle || null;
            const insertCount = looseComponents.filter(comp => comp.type === 'Insert').length;
            const sizes = [];
            if (forced && INSERTS_PER[forced]) {
                const required = INSERTS_PER[forced];
                for (let remaining = insertCount; remaining >= required; remaining -= required) sizes.push(required);
            } else {
                let remaining = insertCount;
                while (remaining >= 2) {
                    if (remaining % 2 === 0) {
                        sizes.push(2);
                        remaining -= 2;
                    } else {
                        sizes.push(3);
                        remaining -= 3;
                    }
                }
            }

            const takeLoose = (type, count) => {
                const selected = [];
                for (let index = 0; index < looseComponents.length && selected.length < count; index++) {
                    if (looseComponents[index].type === type) {
                        selected.push(looseComponents[index]);
                        looseComponents.splice(index, 1);
                        index--;
                    }
                }
                return selected;
            };

            const newlyAssembledSetIds = [];
            const newlyAssembledComponents = [];
            for (const insertSize of sizes) {
                const vehicleType = insertSize === 3 ? 'Scooter' : 'Motorcycle';
                const counts = looseComponents.reduce((acc, comp) => {
                    acc[comp.type] = (acc[comp.type] || 0) + 1;
                    return acc;
                }, {});
                if ((counts.Insert || 0) < insertSize || (counts.Pallet || 0) < 1 ||
                    (counts.Sleeve || 0) < 1 || (counts.Lid || 0) < 1) {
                    continue;
                }

                let newSetId;
                let attempts = 0;
                do {
                    newSetId = `FLC-${vehicleType === 'Scooter' ? 'S' : 'M'}-${Math.floor(1000 + Math.random() * 9000)}`;
                    const [duplicate] = await conn.query('SELECT set_id FROM containers WHERE set_id = ?', [newSetId]);
                    if (duplicate.length === 0) break;
                    attempts++;
                } while (attempts < 10);
                if (attempts >= 10) throw new Error('Could not generate a unique set ID. Please retry the scan.');

                const assembled = [
                    ...takeLoose('Insert', insertSize),
                    ...takeLoose('Pallet', 1),
                    ...takeLoose('Sleeve', 1),
                    ...takeLoose('Lid', 1),
                ];
                const assetIds = assembled.map(comp => comp.asset_id);
                const layerPadCount = LAYER_PADS_PER[vehicleType];

                await conn.query(
                    'INSERT INTO containers (set_id, vehicle_type, status, current_location_id, dispatch_time) VALUES (?, ?, "dispatched", ?, NOW())',
                    [newSetId, vehicleType, destination_location_id]
                );
                await conn.query(
                    'UPDATE components SET set_id = ?, status = "in_use", current_location_id = ? WHERE asset_id IN (?)',
                    [newSetId, destination_location_id, assetIds]
                );

                newlyAssembledSetIds.push(newSetId);
                newlyAssembledComponents.push(...assembled.map(comp => ({ ...comp, set_id: newSetId })));
                for (const comp of assembled) {
                    await historyController.logHistory('ASSEMBLED', comp.asset_id, {
                        set_id: newSetId,
                        location_id: destination_location_id,
                        note: `Auto-assembled at dispatch using ${vehicleType} configuration; ${layerPadCount} separator(s) counted from vehicle configuration.`
                    }, conn);
                }
            }

            // Existing sets + newly assembled sets share one challan header.
            const allDispatchedSetIds = [...existingSetIds, ...newlyAssembledSetIds];
            const looseAssetIds = looseComponents.map(comp => comp.asset_id);
            const challanSuffix = `${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
            challanNo = `DC-AUTO-${challanSuffix}`;

            const [challanResult] = await conn.query(
                `INSERT INTO delivery_challans
                 (challan_no, from_location_id, to_location_id, vehicle_no, driver_name, status)
                 VALUES (?, ?, ?, ?, ?, 'dispatched')`,
                [challanNo, source_location_id, destination_location_id, vehicle_no, driver_name]
            );
            const challanId = challanResult.insertId;

            if (allDispatchedSetIds.length > 0) {
                await conn.query(
                    'INSERT INTO challan_sets (challan_id, set_id) VALUES ?',
                    [allDispatchedSetIds.map(id => [challanId, id])]
                );
                // Existing sets are moved now; newly assembled sets were created at destination.
                if (existingSetIds.length > 0) {
                    await conn.query(
                        'UPDATE containers SET status = "dispatched", current_location_id = ?, dispatch_time = NOW() WHERE set_id IN (?)',
                        [destination_location_id, existingSetIds]
                    );
                    await conn.query(
                        'UPDATE components SET current_location_id = ? WHERE set_id IN (?)',
                        [destination_location_id, existingSetIds]
                    );
                }
            }

            // Leftover loose items remain unassembled but are explicitly associated
            // with this DC so they appear in its printed material totals.
            if (looseAssetIds.length > 0) {
                await conn.query(
                    'INSERT INTO challan_loose_components (challan_id, asset_id) VALUES ?',
                    [looseAssetIds.map(assetId => [challanId, assetId])]
                );
                await conn.query(
                    'UPDATE components SET current_location_id = ?, status = "in_use" WHERE asset_id IN (?)',
                    [destination_location_id, looseAssetIds]
                );
            }

            const existingSetComponents = components.filter(comp => comp.set_id && existingSetIds.includes(comp.set_id));
            for (const comp of existingSetComponents) {
                await historyController.logHistory('DISPATCHED', comp.asset_id, {
                    set_id: comp.set_id,
                    challan_no: challanNo,
                    location_id: destination_location_id,
                    note: 'Dispatched with existing set'
                }, conn);
            }
            for (const comp of newlyAssembledComponents) {
                await historyController.logHistory('DISPATCHED', comp.asset_id, {
                    set_id: comp.set_id,
                    challan_no: challanNo,
                    location_id: destination_location_id,
                    note: 'Dispatched with newly assembled set'
                }, conn);
            }
            for (const comp of looseComponents) {
                await historyController.logHistory('DISPATCHED', comp.asset_id, {
                    challan_no: challanNo,
                    location_id: destination_location_id,
                    note: 'Dispatched as loose component'
                }, conn);
            }

            setsDispatched = allDispatchedSetIds;
            await conn.commit();

            // Notify opted-in destination contacts after the successful handheld dispatch.
            void notifyHandheldMovement({
                eventKey: 'component_dispatch',
                components,
                setIds: allDispatchedSetIds,
                challanId,
                challanNo,
                fromId: source_location_id,
                toId: destination_location_id,
                locationId: destination_location_id
            });

            // Send the DC-created email only after the dispatch transaction commits.
            // Email failures are isolated and must never roll back or fail a successful scan.
            notifyScanDcCreated({
                challanId,
                challanNo,
                toId: destination_location_id,
                vehicleNo: vehicle_no,
                driverName: driver_name
            });

            // Send the matching DC-created SMS using the same acknowledgement link.
            void notifyScanDcCreatedSms({
                challanId,
                challanNo,
                fromId: source_location_id,
                toId: destination_location_id,
                vehicleNo: vehicle_no,
                driverName: driver_name
            });

            return res.status(200).json({
                success: true,
                message: 'Dispatch scan processed and one delivery challan generated.',
                challan_no: challanNo,
                challan_id: challanId,
                sets_count: allDispatchedSetIds.length,
                loose_components_count: looseAssetIds.length,
                sets_dispatched: setsDispatched
            });
        }


        // ── A. PROCESS SETS (Single or Bulk) ──
        if (setIds.length > 0) {
            let expectedStatuses = ['assembled'];
            if (action === 'receive') expectedStatuses = ['dispatched'];
            if (action === 'return') expectedStatuses = ['dispatched', 'received'];

            const [validSets] = await conn.query(
                'SELECT set_id, vehicle_type FROM containers WHERE set_id IN (?) AND status IN (?)',
                [setIds, expectedStatuses]
            );
            
            if (validSets.length !== setIds.length) {
                const validSetIds = validSets.map(s => s.set_id);
                const invalidComponents = components.filter(c => c.set_id && !validSetIds.includes(c.set_id));
                looseComponents.push(...invalidComponents);
                setIds.length = 0; 
                setIds.push(...validSetIds);
            }

            if (setIds.length > 0) {
                if (action === 'receive') {
                    // ── RECEIVING A SET ──
                    await conn.query('UPDATE containers SET status = "received", received_at = NOW() WHERE set_id IN (?)', [setIds]);
                    const [setComps] = await conn.query('SELECT asset_id, set_id FROM components WHERE set_id IN (?)', [setIds]);
                    for (const comp of setComps) {
                        await historyController.logHistory('RECEIVED', comp.asset_id, { 
                            set_id: comp.set_id,
                            location_id: destination_location_id,
                            note: 'Received via Handheld'
                        }, conn);
                    }
                } else if (action === 'return') {
                    // ── RETURNING A SET ──
                    
                    // 1. Fetch components BEFORE unlinking
                    const [setComps] = await conn.query('SELECT asset_id, set_id FROM components WHERE set_id IN (?)', [setIds]);

                    // 2. Get the return location details from DB
                    const [locRows] = await conn.query('SELECT location_name, is_disassembly_hub FROM locations WHERE id = ?', [destination_location_id]);
                    const returnLocation = locRows[0];
                    const isHub = returnLocation?.is_disassembly_hub;

                    // 3. Update container status and move to the SELECTED destination
                    await conn.query(
                        'UPDATE containers SET status = "returned", returned_at = NOW(), current_location_id = ? WHERE set_id IN (?)', 
                        [destination_location_id, setIds]
                    );
                    
                    // 4. Check if the destination is a disassembly hub
                    if (isHub) {
                        // Log DISASSEMBLED first
                        for (const comp of setComps) {
                            await historyController.logHistory('DISASSEMBLED', comp.asset_id, { 
                                set_id: comp.set_id, 
                                location_id: destination_location_id, 
                                note: `Auto-disassembled at ${returnLocation.location_name}` 
                            }, conn);
                        }
                        
                        // Now unlink them and make available
                        await conn.query('UPDATE components SET current_location_id = ?, set_id = NULL, status = "available" WHERE set_id IN (?)', [destination_location_id, setIds]);
                    } else {
                        // If returning to a non-hub (like Papl), keep the set assembled but move it
                        await conn.query('UPDATE components SET current_location_id = ? WHERE set_id IN (?)', [destination_location_id, setIds]);
                    }
                    
                    // 5. Log the RETURNED event dynamically
                    for (const comp of setComps) {
                        await historyController.logHistory('RETURNED', comp.asset_id, { 
                            set_id: comp.set_id, 
                            location_id: destination_location_id, 
                            note: `Returned to ${returnLocation?.location_name || 'Location'}` 
                        }, conn);
                    }
                } else {
                    // ── DISPATCHING A SET ──
                    const [allDbComponents] = await conn.query('SELECT set_id, rfid_tag_id, type FROM components WHERE set_id IN (?)', [setIds]);
                    const dbCompMap = allDbComponents.reduce((acc, curr) => {
                        if (!acc[curr.set_id]) acc[curr.set_id] = [];
                        acc[curr.set_id].push(curr);
                        return acc;
                    }, {});

                    for (const setId of setIds) {
                        const expectedParts = dbCompMap[setId] || [];

                        // Layer pads are non-RFID consumables. Older sets may have
                        // legacy Layer Pad component rows; never require them at dispatch.
                        const trackedParts = expectedParts.filter(
                            c => String(c.type || '').trim().toLowerCase() !== 'layer pad'
                        );
                        const missingParts = trackedParts.filter(c => !uniqueTags.includes(c.rfid_tag_id));
                        
                        if (missingParts.length > 0) {
                            const excId = 'EXC-' + Math.floor(1000 + Math.random() * 9000);
                            const missingTypes = missingParts.map(p => p.type).join(', ');
                            
                            await conn.query(
                                'INSERT INTO exceptions (exception_id, set_id, reason, status, owner_role) VALUES (?, ?, ?, ?, ?)', 
                                [excId, setId, `Gate scan incomplete. Missing: ${missingTypes}`, 'open', 'supervisor']
                            );
                            
                            await conn.query(
                                'INSERT INTO audit_logs (action_type, entity_id, user_id, details) VALUES (?, ?, ?, ?)',
                                ['INCOMPLETE_DISPATCH', setId, operator_id, JSON.stringify({ message: `Set missing: ${missingTypes}`, exception_id: excId })]
                            );

                            throw new Error(`Incomplete Set ${setId}. Missing: ${missingTypes}. Exception ${excId} generated.`);
                        }
                    }

                    challanNo = `DC-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
                    
                    // ✅ FIXED: Uses dynamic source_location_id and destination_location_id
                    const [challanResult] = await conn.query(
                        `INSERT INTO delivery_challans (challan_no, from_location_id, to_location_id, vehicle_no, driver_name, status) 
                         VALUES (?, ?, ?, ?, ?, 'dispatched')`,
                        [challanNo, source_location_id, destination_location_id, vehicle_no, driver_name]
                    );
                    
                    const challanId = challanResult.insertId;
                    await conn.query('INSERT INTO challan_sets (challan_id, set_id) VALUES ?', [setIds.map(id => [challanId, id])]);
                    await conn.query('UPDATE containers SET status = "dispatched", current_location_id = ?, dispatch_time = NOW() WHERE set_id IN (?)', [destination_location_id, setIds]);
                    await conn.query('UPDATE components SET current_location_id = ? WHERE set_id IN (?)', [destination_location_id, setIds]);

                    const setComponents = components.filter(c => c.set_id && setIds.includes(c.set_id));
                    for (const comp of setComponents) {
                        await historyController.logHistory('DISPATCHED', comp.asset_id, { set_id: comp.set_id, challan_no: challanNo, location_id: destination_location_id, note: 'Dispatched with Set' }, conn);
                    }
                    setsDispatched = setIds;
                }
            }
        }

        // ── B. PROCESS LOOSE COMPONENTS (Handheld Scans) ──
        if (looseComponents.length > 0) {
            const scannedCounts = looseComponents.reduce((acc, comp) => {
                acc[comp.type] = (acc[comp.type] || 0) + 1;
                return acc;
            }, {});

            const forcedVehicle  = req.body.vehicle_type || null;
            const INSERTS_PER    = { Motorcycle: 2, Scooter: 3 };

            // Layer pads are non-RFID consumables. Count them virtually per set;
            // never fetch, store, link, or track them in the components table.
            const LAYER_PADS_PER = { Motorcycle: 2, Scooter: 3 };

            const splitInserts = (n, forced) => {
                const sizes = [];
                if (forced && INSERTS_PER[forced]) {
                    const k = INSERTS_PER[forced];
                    for (let used = 0; used + k <= n; used += k) sizes.push(k);
                    return sizes;
                }
                while (n >= 2) {
                    if (n % 2 === 0) { sizes.push(2); n -= 2; }
                    else             { sizes.push(3); n -= 3; }
                }
                return sizes; 
            };

            const take = (type, max) => {
                const got = [];
                for (let j = 0; j < looseComponents.length && got.length < max; j++) {
                    if (looseComponents[j].type === type) {
                        got.push(looseComponents[j]);
                        looseComponents.splice(j, 1);
                        j--;
                    }
                }
                return got;
            };

            if (action === 'dispatch') {
                const insertCount = looseComponents.filter(c => c.type === 'Insert').length;
                const sizes = splitInserts(insertCount, forcedVehicle);

                for (let i = 0; i < sizes.length; i++) {
                    const matchedVehicle = sizes[i] === 3 ? 'Scooter' : 'Motorcycle';

                    // A set is complete only when all RFID-tracked components are present.
                    // Layer pads are counted from vehicle configuration and are not physical
                    // RFID/database records.
                    const availableCounts = looseComponents.reduce((acc, comp) => {
                        acc[comp.type] = (acc[comp.type] || 0) + 1;
                        return acc;
                    }, {});
                    if (
                        (availableCounts['Insert'] || 0) < sizes[i] ||
                        (availableCounts['Pallet'] || 0) < 1 ||
                        (availableCounts['Sleeve'] || 0) < 1 ||
                        (availableCounts['Lid'] || 0) < 1
                    ) {
                        continue;
                    }

                    const prefix = matchedVehicle === 'Scooter' ? 'FLC-S' : 'FLC-M';
                    const newSetId = `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
                    const setComponents = [
                        ...take('Insert', sizes[i]),
                        ...take('Pallet', 1),
                        ...take('Sleeve', 1),
                        ...take('Lid', 1),
                    ];
                    const setAssetIds = setComponents.map(c => c.asset_id);
                    const virtualLayerPadCount = LAYER_PADS_PER[matchedVehicle];
                    const note = `Auto-assembled by inserts (${matchedVehicle}); ${virtualLayerPadCount} layer pads counted automatically (not RFID-tracked)`;

                    await conn.query(
                        'INSERT INTO containers (set_id, vehicle_type, status, current_location_id, dispatch_time) VALUES (?, ?, "dispatched", ?, NOW())',
                        [newSetId, matchedVehicle, destination_location_id]
                    );
                    await conn.query(
                        'UPDATE components SET set_id = ?, status = "in_use", current_location_id = ? WHERE asset_id IN (?)',
                        [newSetId, destination_location_id, setAssetIds]
                    );

                    const autoChallanNo = `DC-AUTO-${Date.now().toString().slice(-6)}-${i}`;
                    
                    // ✅ FIXED: Uses dynamic source_location_id and destination_location_id
                    const [challanResult] = await conn.query(
                        `INSERT INTO delivery_challans (challan_no, from_location_id, to_location_id, vehicle_no, driver_name, status) 
                         VALUES (?, ?, ?, 'Auto', 'System', 'dispatched')`,
                        [autoChallanNo, source_location_id, destination_location_id]
                    );
                    await conn.query('INSERT INTO challan_sets (challan_id, set_id) VALUES (?, ?)', [challanResult.insertId, newSetId]);

                    for (const comp of setComponents) {
                        await historyController.logHistory('ASSEMBLED', comp.asset_id, { set_id: newSetId, location_id: destination_location_id, note }, conn);
                        await historyController.logHistory('DISPATCHED', comp.asset_id, { set_id: newSetId, challan_no: autoChallanNo, location_id: destination_location_id }, conn);
                    }
                    setsDispatched.push(newSetId);
                }
            }

            // Process any remaining loose components
            if (looseComponents.length > 0) {
                const looseIds = looseComponents.map(c => c.asset_id);
                const newLooseStatus = (action === 'receive' || action === 'return') ? 'available' : 'in_use';
                await conn.query(
                    'UPDATE components SET current_location_id = ?, status = ? WHERE asset_id IN (?)',
                    [destination_location_id, newLooseStatus, looseIds]
                );
                for (const comp of looseComponents) {
                    await historyController.logHistory(action === 'dispatch' ? 'DISPATCHED' : (action === 'receive' ? 'RECEIVED' : 'RETURNED'), comp.asset_id, { 
                        location_id: destination_location_id,
                        note: `Scanned as loose component (${newLooseStatus})` 
                    }, conn);
                }
            }
        }

        await conn.commit();

        if (action === 'receive' || action === 'return') {
            void notifyHandheldMovement({
                eventKey: action === 'receive' ? 'component_received' : 'component_returned',
                components,
                setIds,
                fromId: source_location_id,
                toId: destination_location_id,
                locationId: destination_location_id
            });
        }

        res.status(200).json({ 
            success: true, 
            message: 'Scan processed successfully.',
            challan_no: challanNo,
            sets_count: setIds.length,
            loose_components_count: looseComponents.length,
            sets_dispatched: setsDispatched
        });

    } catch (err) {
        await conn.rollback();
        res.status(400).json({ error: err.message });
    } finally {
        conn.release();
    }
};

// ── BULK RECEIVE (Customer receives the truck) ──
exports.bulkReceive = async (req, res) => {
    const { scanned_rfid_tags } = req.body;
    if (!scanned_rfid_tags || scanned_rfid_tags.length === 0) return res.status(400).json({ error: 'No tags scanned' });

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        
        const uniqueTags = [...new Set(scanned_rfid_tags)];
        const [components] = await conn.query('SELECT set_id FROM components WHERE rfid_tag_id IN (?)', [uniqueTags]);
        const setIds = [...new Set(components.map(c => c.set_id).filter(id => id))];

        if (setIds.length === 0) throw new Error('No valid sets found for the scanned tags.');

        // Check if they are actually dispatched
        const [validSets] = await conn.query('SELECT set_id, current_location_id FROM containers WHERE set_id IN (?) AND status = "dispatched"', [setIds]);
        if (validSets.length !== setIds.length) throw new Error('One or more sets are not in "dispatched" status.');

        const locationId = validSets[0].current_location_id;

        // Update to received
        await conn.query('UPDATE containers SET status = "received", received_at = NOW() WHERE set_id IN (?)', [setIds]);
        
        // Log history for every component
        const [setComps] = await conn.query('SELECT asset_id, set_id, type FROM components WHERE set_id IN (?)', [setIds]);
        for (const comp of setComps) {
            await historyController.logHistory('RECEIVED', comp.asset_id, { 
                set_id: comp.set_id,
                location_id: locationId,
                note: 'Bulk received at customer'
            }, conn);
        }

        await conn.commit();
        void notifyHandheldMovement({
            eventKey: 'component_received',
            components: setComps,
            setIds,
            toId: locationId,
            locationId
        });
        res.json({ success: true, message: `${setIds.length} Sets successfully received.`, sets_count: setIds.length });
    } catch (err) {
        await conn.rollback();
        res.status(400).json({ error: err.message });
    } finally { conn.release(); }
};

// ── BULK RETURN (Empty sets return to hub) ──
exports.bulkReturn = async (req, res) => {
    const { scanned_rfid_tags, return_location_id = 1 } = req.body;
    if (!scanned_rfid_tags || scanned_rfid_tags.length === 0) return res.status(400).json({ error: 'No tags scanned' });

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        
        const uniqueTags = [...new Set(scanned_rfid_tags)];
        const [scannedComponents] = await conn.query(
            'SELECT asset_id, set_id FROM components WHERE rfid_tag_id IN (?) AND set_id IS NOT NULL',
            [uniqueTags]
        );
        const setIds = [...new Set(scannedComponents.map(c => c.set_id))];

        if (setIds.length === 0) throw new Error('No valid sets found for the scanned tags.');

        const [validSets] = await conn.query(
            'SELECT set_id, current_location_id FROM containers WHERE set_id IN (?) AND status IN ("dispatched", "received")',
            [setIds]
        );
        if (validSets.length !== setIds.length) {
            throw new Error('One or more sets are not in a returnable state.');
        }

        // Snapshot every component and each set's origin before unlinking.
        const [setComponents] = await conn.query(
            'SELECT asset_id, set_id, type FROM components WHERE set_id IN (?)',
            [setIds]
        );
        if (setComponents.length === 0) {
            throw new Error('No components are currently linked to the selected sets.');
        }

        const [locationRows] = await conn.query(
            'SELECT location_name, is_disassembly_hub FROM locations WHERE id = ?',
            [return_location_id]
        );
        if (locationRows.length === 0) {
            throw new Error(`Return location ${return_location_id} was not found.`);
        }
        const returnLocation = locationRows[0];
        const isDisassemblyHub = Number(returnLocation.is_disassembly_hub) === 1;
        const originBySet = new Map(validSets.map(row => [row.set_id, row.current_location_id]));

        await conn.query(
            'UPDATE containers SET status = "returned", returned_at = NOW(), current_location_id = ? WHERE set_id IN (?)',
            [return_location_id, setIds]
        );

        if (isDisassemblyHub) {
            // Record disassembly for the saved membership before clearing set_id.
            for (const comp of setComponents) {
                await historyController.logHistory('DISASSEMBLED', comp.asset_id, {
                    set_id: comp.set_id,
                    location_id: return_location_id,
                    note: `Bulk auto-disassembled at ${returnLocation.location_name}`
                }, conn);
            }

            await conn.query(
                'UPDATE components SET current_location_id = ?, set_id = NULL, status = "available" WHERE set_id IN (?)',
                [return_location_id, setIds]
            );
        } else {
            await conn.query(
                'UPDATE components SET current_location_id = ? WHERE set_id IN (?)',
                [return_location_id, setIds]
            );
        }

        // Record RETURNED for every component using the saved set membership.
        for (const comp of setComponents) {
            await historyController.logHistory('RETURNED', comp.asset_id, {
                set_id: comp.set_id,
                moved_from_location_id: originBySet.get(comp.set_id) ?? null,
                location_id: return_location_id,
                note: 'Bulk returned'
            }, conn);
        }

        await conn.commit();
        void notifyHandheldMovement({
            eventKey: 'component_returned',
            components: setComponents,
            setIds,
            toId: return_location_id,
            locationId: return_location_id
        });
        res.json({ success: true, message: `${setIds.length} Sets successfully returned to hub and disassembled.`, sets_count: setIds.length });
    } catch (err) {
        await conn.rollback();
        res.status(400).json({ error: err.message });
    } finally { conn.release(); }
};