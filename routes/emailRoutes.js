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

// Existing email settings and reporting endpoints retain their original access behaviour.
router.get('/email-settings', emailController.getSettings);
router.post('/email-settings', emailController.saveSettings);
router.post('/email-settings/send', emailController.sendReport);

// New composer and stock automation are restricted to Admin and Super Admin.
router.get('/email-stock/schedule', adminsOnly, emailComposerController.getStockSchedule);
router.get('/email-stock/workbook/:locationId', adminsOnly, emailComposerController.downloadLocationStockWorkbook);
router.put('/email-stock/schedule', adminsOnly, emailComposerController.updateStockSchedule);
router.get('/email-mis/schedule', adminsOnly, emailComposerController.getMisSchedule);
router.put('/email-mis/schedule', adminsOnly, emailComposerController.updateMisSchedule);
router.post('/email-stock/send-now', adminsOnly, emailComposerController.sendStockReportNow);
router.get('/email-report-schedules/:scheduleKey', adminsOnly, emailComposerController.getReportSchedule);
router.put('/email-report-schedules/:scheduleKey', adminsOnly, emailComposerController.updateReportSchedule);

// Existing group management.
router.get('/email-groups', emailGroupController.list);
router.post('/email-groups', emailGroupController.create);
router.put('/email-groups/:id', emailGroupController.update);
router.delete('/email-groups/:id', emailGroupController.remove);
router.post('/email-groups/:id/members', emailGroupController.addMember);
router.delete('/email-groups/:id/members/:email', emailGroupController.removeMember);

// Existing templates.
router.get('/email-templates', emailTemplateController.list);
router.put('/email-templates/:id', emailTemplateController.update);

// Existing delivery log, test trigger and retry.
router.get('/email-log', emailLogController.list);
router.post('/email-trigger/test', emailLogController.testTrigger);
router.post('/email-log/:id/retry', emailLogController.retry);

module.exports = router;
