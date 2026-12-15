const express = require('express');
const router = express.Router();
const controller = require('../controllers/challanAcknowledgementController');
const { verifyToken, requireRole } = require('../middleware/authMiddleware');

router.get('/:token', controller.getByToken);
router.post('/:token/confirm', verifyToken, requireRole([1, 2]), controller.confirm);

module.exports = router;
