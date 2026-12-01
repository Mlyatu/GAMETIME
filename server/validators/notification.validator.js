const { query } = require('express-validator');
const { paginationValidators } = require('./common.validator');

const listNotificationsValidators = [
  ...paginationValidators,
  query('unreadOnly').optional().isIn(['true', 'false']).withMessage('unreadOnly must be true or false'),
];

module.exports = { listNotificationsValidators };
