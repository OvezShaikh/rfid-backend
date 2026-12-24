const express = require('express');
const controller = require('../controllers/smsController');
const router = express.Router();

router.get('/events', controller.getEvents);
router.get('/settings', controller.getSettings);
router.get('/modem/status', controller.getModemStatus);
router.put('/settings', controller.updateSettings);
router.get('/templates', controller.listTemplates);
router.post('/templates', controller.createTemplate);
router.put('/templates/:id', controller.updateTemplate);
router.delete('/templates/:id', controller.deleteTemplate);
router.post('/send', controller.send);
router.get('/logs', controller.listLogs);
router.get('/delivery-log', controller.listDeliveryLog);

module.exports = router;
