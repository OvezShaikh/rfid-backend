// routes/emailRoutes.js
const express = require('express');
const router = express.Router();
const emailController = require('../controllers/emailController');
const emailComposerController = require('../controllers/emailComposerController');
const emailGroupController = require('../controllers/emailGroupController');
const emailTemplateController = require('../controllers/emailTemplateController');
const emailLogController = require('../controllers/emailLogController');
const { requireRole } = require('../middleware/authMiddleware');

const adminsOnly = requireRole([1, 2]);

router.get('/email-settings', emailController.getSettings);
router.post('/email-settings', adminsOnly, emailController.saveSettings);
router.post('/email-settings/send', adminsOnly, emailController.sendReport);

router.post('/email-compose/send', adminsOnly, emailComposerController.sendComposedEmail);
router.get('/email-stock/schedule', adminsOnly, emailComposerController.getStockSchedule);
router.put('/email-stock/schedule', adminsOnly, emailComposerController.updateStockSchedule);
router.post('/email-stock/send-now', adminsOnly, emailComposerController.sendStockReportNow);

router.get('/email-groups', emailGroupController.list);
router.post('/email-groups', adminsOnly, emailGroupController.create);
router.put('/email-groups/:id', adminsOnly, emailGroupController.update);
router.delete('/email-groups/:id', adminsOnly, emailGroupController.remove);
router.post('/email-groups/:id/members', adminsOnly, emailGroupController.addMember);
router.delete('/email-groups/:id/members/:email', adminsOnly, emailGroupController.removeMember);

router.get('/email-templates', emailTemplateController.list);
router.put('/email-templates/:id', adminsOnly, emailTemplateController.update);

router.get('/email-log', emailLogController.list);
router.post('/email-trigger/test', adminsOnly, emailLogController.testTrigger);
router.post('/email-log/:id/retry', adminsOnly, emailLogController.retry);

module.exports = router;
