// =====================================================================
// PRIVATE UPLOAD CONTROLLER
// =====================================================================
// Payment proofs and match-result screenshots are sensitive: they can
// contain names, phone numbers, and transaction references. They are
// never served by the public /uploads static route. These endpoints
// authenticate the caller, check ownership/staff access, and then
// stream the file with a sandboxing CSP.
// =====================================================================

const asyncHandler = require('../utils/asyncHandler');
const paymentModel = require('../models/payment.model');
const resultModel = require('../models/result.model');
const { query } = require('../config/database');
const { sendStoredUpload } = require('../utils/sendUpload');

const STAFF_ROLES = ['admin', 'moderator'];

/** GET /api/upload/payment/:uuid — owner or staff only. */
const getPaymentProof = asyncHandler(async (req, res) => {
  const payment = await paymentModel.findByUuid(req.params.uuid);
  if (!payment) {
    return res.status(404).json({ success: false, message: 'Payment not found' });
  }

  const isOwner = payment.user_uuid === req.user.uuid;
  if (!isOwner && !STAFF_ROLES.includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'You do not have permission to view this file' });
  }

  return sendStoredUpload(res, payment.proof_screenshot_url);
});

/** GET /api/upload/result/:uuid — submitter, match participant, or staff only. */
const getResultScreenshot = asyncHandler(async (req, res) => {
  const result = await resultModel.findByUuid(req.params.uuid);
  if (!result) {
    return res.status(404).json({ success: false, message: 'Result submission not found' });
  }

  let allowed = result.submitted_by_uuid === req.user.uuid || STAFF_ROLES.includes(req.user.role);
  if (!allowed) {
    const participant = await query(
      `SELECT EXISTS (
         SELECT 1
         FROM matches m
         JOIN tournament_participants tp
           ON tp.id IN (m.home_participant_id, m.away_participant_id)
         WHERE m.uuid = $1
           AND tp.status = 'approved'
           AND (tp.user_id = $2 OR EXISTS (
             SELECT 1 FROM team_members tm
             WHERE tm.team_id = tp.team_id AND tm.user_id = $2
           ))
       ) AS is_participant`,
      [result.match_uuid, req.user.id]
    );
    allowed = participant.rows[0]?.is_participant === true;
  }

  if (!allowed) {
    return res.status(403).json({ success: false, message: 'You do not have permission to view this file' });
  }

  return sendStoredUpload(res, result.screenshot_url);
});

module.exports = { getPaymentProof, getResultScreenshot };
