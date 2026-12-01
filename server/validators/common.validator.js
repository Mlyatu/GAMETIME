// =====================================================================
// COMMON VALIDATORS
// =====================================================================
// Reusable query-param rules. Every list endpoint gets a hard cap on
// `limit` so a client can't ask for 1,000,000 rows or a fractional page.
// =====================================================================

const { query } = require('express-validator');

const paginationValidators = [
  query('page').optional().isInt({ min: 1 }).withMessage('page must be a positive integer').toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be between 1 and 100').toInt(),
];

// Chat history uses an id cursor rather than page numbers, but still
// needs a hard limit so a single request can't pull the entire database.
const chatHistoryValidators = [
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('limit must be between 1 and 100').toInt(),
  query('before').optional().isInt({ min: 0 }).withMessage('before must be a message id').toInt(),
];

module.exports = { paginationValidators, chatHistoryValidators };
