const express = require('express');
const router = express.Router();
const clientController = require('../controllers/clientController');
const { verifyToken } = require('../middleware/authMiddleware'); // Your existing JWT middleware

// ✅ Inline check: Only allows Super Admin (Role 1)
const requireSuperAdmin = (req, res, next) => {
  if (req.user?.role_id !== 1) {
    return res.status(403).json({ error: 'Access denied. Super Admin privileges required.' });
  }
  next();
};

// Manual communications can read active client contacts, but only Super Admin
// retains permission to create, edit or delete client/contact records.
const requireCommunicationsAdmin = (req, res, next) => {
  if (![1, 2].includes(Number(req.user?.role_id))) {
    return res.status(403).json({ error: 'Access denied. Admin or Super Admin privileges required.' });
  }
  next();
};

router.get('/recipient-directory', verifyToken, requireCommunicationsAdmin, clientController.getRecipientDirectory);

// All client management routes below remain Super Admin-only.
router.use(verifyToken, requireSuperAdmin);

router.get('/', clientController.getClients);
router.get('/:id/contacts', clientController.getClientContacts);
router.post('/:id/contacts', clientController.createClientContact);
router.put('/:id/contacts/:contactId', clientController.updateClientContact);
router.delete('/:id/contacts/:contactId', clientController.deleteClientContact);
router.post('/', clientController.createClient);
router.put('/:id', clientController.updateClient);
router.delete('/:id', clientController.deleteClient);

module.exports = router;