const express = require('express');
const cors = require('cors');
const assetRoutes = require('./routes/assetRoutes');
const scanRoutes = require('./routes/scanRoutes');
const locationRoutes = require('./routes/locationRoutes');
const containerRoutes = require('./routes/containerRoutes');
const challanRoutes = require('./routes/challanRoutes');
const challanAcknowledgementRoutes = require('./routes/challanAcknowledgementRoutes');
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const { verifyToken, requireRole } = require('./middleware/authMiddleware');
const reportRoutes = require('./routes/reportRoutes');
const misRoutes = require('./routes/misRoutes');
const whatsappController = require('./controllers/whatsappController');
const whatsappWebhookController = require('./controllers/whatsappWebhookController');
const deviceRoutes = require('./routes/deviceRoutes');
const clientRoutes = require('./routes/clientRoutes');
const emailRoutes = require('./routes/emailRoutes');
const emailComposerController = require('./controllers/emailComposerController');
const reportScheduleRoutes = require('./routes/reportScheduleRoutes');
const smsRoutes = require('./routes/smsRoutes');

const app = express();

app.use(cors());
// Only the composer endpoint accepts larger JSON bodies for bounded file attachments.
app.post('/api/email-compose/send', express.json({ limit: '12mb' }), verifyToken, requireRole([1, 2]), emailComposerController.sendComposedEmail);
app.use(express.json());

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);

app.use('/api/assets', verifyToken, assetRoutes);
app.use('/api/containers', verifyToken, containerRoutes);
app.use('/api/locations', verifyToken, locationRoutes);
app.use('/api/challan-acknowledgements', challanAcknowledgementRoutes);
app.use('/api/challans', verifyToken, challanRoutes);
app.use('/api/scan', verifyToken, scanRoutes);

const configController = require('./controllers/configController');
app.get('/api/configs/vehicles', configController.getVehicleConfigs);
app.post('/api/configs/vehicles', configController.createVehicleConfig);

app.get('/health', (req, res) => res.status(200).send('Server is running.'));
app.use('/api/reports', reportRoutes);
app.use('/api/mis', misRoutes);
app.post('/api/whatsapp/simulate', whatsappController.simulateChat);
app.get('/api/whatsapp/webhook', whatsappWebhookController.verifyWebhook);
app.post('/api/whatsapp/webhook', whatsappWebhookController.handleWebhook);
app.use('/api/devices', deviceRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api', verifyToken, emailRoutes);
app.use('/api/report-schedule', verifyToken, reportScheduleRoutes);
// SMS administration is restricted to Admin and Super Admin; the provider remains mock-only.
app.use('/api/sms', verifyToken, requireRole([1, 2]), smsRoutes);

const PORT = process.env.PORT || 5000;
const { startScheduler } = require('./services/reportScheduler');
app.listen(PORT, () => {
  console.log(`Backend running on port ${PORT}`);
  startScheduler();
});
