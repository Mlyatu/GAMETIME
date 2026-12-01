// =====================================================================
// CHAT ROUTES — /api/chat
// =====================================================================

const express = require('express');
const router = express.Router();

const chatController = require('../controllers/chat.controller');
const requireAuth = require('../middleware/auth');
const { handleValidationErrors } = require('../validators/auth.validator');
const { chatHistoryValidators } = require('../validators/common.validator');

router.get('/:channel/messages', requireAuth, chatHistoryValidators, handleValidationErrors, chatController.getMessages);

module.exports = router;
