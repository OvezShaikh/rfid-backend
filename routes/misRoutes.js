const express = require('express');
const router = express.Router();
const { verifyToken, requireRole } = require('../middleware/authMiddleware');
const misController = require('../controllers/misController');

router.use(verifyToken, requireRole([1, 2]));
router.get('/dashboard', misController.getDashboard);
router.get('/workbook', misController.getWorkbook);

module.exports = router;
