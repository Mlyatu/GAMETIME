// =====================================================================
// PRIVATE UPLOAD ROUTES — /api/upload
// =====================================================================
// Deliberately separate from the public /uploads static directory.
// =====================================================================

const express = require('express');
const router = express.Router();

const uploadController = require('../controllers/upload.controller');
const requireAuth = require('../middleware/auth');

router.get('/payment/:uuid', requireAuth, uploadController.getPaymentProof);
router.get('/result/:uuid', requireAuth, uploadController.getResultScreenshot);

module.exports = router;
