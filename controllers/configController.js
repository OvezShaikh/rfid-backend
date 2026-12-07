const db = require('../config/db');

// Layer Pads are consumables and are counted virtually, not as RFID assets.
const LAYER_PADS_PER = { Motorcycle: 2, Scooter: 3 };

// Get rules for all vehicle types, including the automatic Layer Pad quantity.
exports.getVehicleConfigs = async (req, res) => {
  try {
    const [rows] = await db.query('SELECT * FROM vehicle_configs');
    const configs = rows.map(row => {
      const automaticLayerPadCount = LAYER_PADS_PER[row.vehicle_type] || 0;
      return {
        ...row,
        required_layer_pads: automaticLayerPadCount,
        automatic_layer_pad_count: automaticLayerPadCount,
        layer_pads_are_rfid_tracked: false,
      };
    });
    res.json(configs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Add a new vehicle type rule (Future-proofing)
exports.createVehicleConfig = async (req, res) => {
  const { vehicle_type, required_inserts, required_layer_pads } = req.body;
  try {
    await db.query(
      'INSERT INTO vehicle_configs (vehicle_type, required_inserts, required_layer_pads) VALUES (?, ?, ?)',
      [vehicle_type, required_inserts, required_layer_pads]
    );
    res.status(201).json({ message: 'Rule added successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};