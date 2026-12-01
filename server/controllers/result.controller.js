// =====================================================================
// RESULT CONTROLLER
// =====================================================================

const asyncHandler = require('../utils/asyncHandler');
const resultModel = require('../models/result.model');
const matchModel = require('../models/match.model');
const tournamentModel = require('../models/tournament.model');
const userModel = require('../models/user.model');
const standingsService = require('../services/standings.service');
const ocrService = require('../services/ocr.service');
const { notifyUser } = require('../services/notification.service');
const { query, withTransaction } = require('../config/database');

/**
 * POST /api/result — a match participant submits a screenshot as
 * evidence of the final score. Tesseract.js reads the image; the
 * OCR-parsed score is used as a fallback only if the player didn't
 * type one in themselves — either way this is just a *claim*, pending
 * admin/moderator approval before it touches the real match record.
 */
const submitResult = asyncHandler(async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'A match screenshot is required' });
  }

  const match = await matchModel.getInternalId(req.body.matchUuid);
  if (!match) {
    return res.status(404).json({ success: false, message: 'Match not found' });
  }
  if (match.status === 'completed') {
    return res.status(400).json({ success: false, message: 'This match has already been completed' });
  }

  const submitter = await userModel.findByUuid(req.user.uuid);
  const participantCheck = await query(
    `SELECT EXISTS (
       SELECT 1
       FROM tournament_participants tp
       WHERE tp.id IN ($1, $2)
         AND tp.status = 'approved'
         AND (tp.user_id = $3 OR EXISTS (
           SELECT 1 FROM team_members tm WHERE tm.team_id = tp.team_id AND tm.user_id = $3
         ))
     ) AS is_participant`,
    [match.home_participant_id, match.away_participant_id, submitter.id]
  );
  if (!participantCheck.rows[0].is_participant) {
    return res.status(403).json({ success: false, message: 'Only a player on one of the approved match sides can submit a result' });
  }
  if (await resultModel.hasPendingForMatch(match.id)) {
    return res.status(409).json({ success: false, message: 'A result is already waiting for review' });
  }

  const screenshotPath = req.file.path;
  const screenshotUrl = `/uploads/results/${req.file.filename}`;

  let ocrResult = { rawText: '', confidence: 0, parsedHomeScore: null, parsedAwayScore: null };
  try {
    ocrResult = await ocrService.extractScoreFromImage(screenshotPath);
  } catch (err) {
    // OCR failing shouldn't block the submission — the player's typed
    // scores (or an admin's manual read of the screenshot later) still work.
    // eslint-disable-next-line no-console
    console.error('OCR extraction failed:', err.message);
  }

  const claimedHomeScore = req.body.claimedHomeScore ?? ocrResult.parsedHomeScore;
  const claimedAwayScore = req.body.claimedAwayScore ?? ocrResult.parsedAwayScore;

  if (claimedHomeScore === null || claimedAwayScore === null || claimedHomeScore === undefined || claimedAwayScore === undefined) {
    return res.status(400).json({
      success: false,
      message: 'Could not determine a score from the screenshot — please enter claimedHomeScore/claimedAwayScore manually',
      data: { ocr: ocrResult },
    });
  }

  const savedResult = await resultModel.createResult({
    matchId: match.id,
    submittedBy: submitter.id,
    claimedHomeScore,
    claimedAwayScore,
    screenshotUrl,
    ocrExtractedText: ocrResult.rawText,
    ocrConfidence: ocrResult.confidence,
  });

  res.status(201).json({
    success: true,
    message: 'Result submitted — awaiting verification',
    data: { result: savedResult, ocr: { confidence: ocrResult.confidence } },
  });
});

/** GET /api/result/match/:matchUuid — all submissions for a match (players + staff can view). */
const listForMatch = asyncHandler(async (req, res) => {
  const match = await matchModel.getInternalId(req.params.matchUuid);
  if (!match) {
    return res.status(404).json({ success: false, message: 'Match not found' });
  }
  const results = await resultModel.listByMatch(match.id);
  res.status(200).json({ success: true, data: { results } });
});

/** GET /api/result/pending — admin/moderator queue of everything awaiting review. */
const listPending = asyncHandler(async (req, res) => {
  const { page = 1, limit = 20 } = req.query;
  const results = await resultModel.listPending({ page, limit });
  res.status(200).json({ success: true, data: { results } });
});

/**
 * PATCH /api/result/:uuid/approve — admin/moderator only.
 * This is the same completion path Step 6's manual PATCH
 * /api/match/:uuid/score uses: writes the confirmed score onto
 * `matches`, recalculates standings, and notifies both participants.
 */
const approveResult = asyncHandler(async (req, res) => {
  const submission = await resultModel.getInternalId(req.params.uuid);
  if (!submission) {
    return res.status(404).json({ success: false, message: 'Result submission not found' });
  }
  if (submission.verification_status !== 'pending') {
    return res.status(400).json({ success: false, message: `This submission was already ${submission.verification_status}` });
  }

  const reviewer = await userModel.findByUuid(req.user.uuid);

  // Approval writes three things that must never disagree: the result
  // row, the confirmed match score, and the cached standings table.
  const approved = await withTransaction(async (client) => {
    const locked = await resultModel.getInternalId(req.params.uuid, client);
    if (!locked || locked.verification_status !== 'pending') {
      const err = new Error('This submission was already reviewed. Refresh and try again.');
      err.statusCode = 409;
      throw err;
    }

    const currentMatch = await matchModel.getInternalId(locked.match_uuid, client);
    if (!currentMatch || currentMatch.status === 'completed') {
      const err = new Error('This match already has a confirmed result');
      err.statusCode = 409;
      throw err;
    }

    await resultModel.updateVerification(locked.id, 'approved', reviewer.id, client);
    const match = await matchModel.setResult(locked.match_id, {
      homeScore: locked.claimed_home_score,
      awayScore: locked.claimed_away_score,
    }, client);
    if (!match) {
      const err = new Error('This match already has a confirmed result');
      err.statusCode = 409;
      throw err;
    }

    const homeParticipant = await tournamentModel.getParticipantByInternalId(match.home_participant_id, client);
    const awayParticipant = await tournamentModel.getParticipantByInternalId(match.away_participant_id, client);
    const matchUuidResult = await client.query('SELECT uuid FROM matches WHERE id = $1', [locked.match_id]);
    const matchUuid = matchUuidResult.rows[0]?.uuid;

    const approvedParticipantsResult = await client.query(
      'SELECT id FROM tournament_participants WHERE tournament_id = $1 AND status = $2',
      [locked.tournament_id, 'approved']
    );
    const participantIds = approvedParticipantsResult.rows.map((r) => r.id);
    await standingsService.recalculateStandings(locked.tournament_id, participantIds, client);

    return {
      homeParticipant,
      awayParticipant,
      matchUuid,
      scoreline: `${locked.claimed_home_score} - ${locked.claimed_away_score}`,
    };
  });

  [approved.homeParticipant, approved.awayParticipant].forEach((participant) => {
    if (participant?.user_id) {
      notifyUser(participant.user_id, {
        type: 'match_completed',
        title: 'Match result approved',
        body: `Final score: ${approved.scoreline}`,
        linkUrl: approved.matchUuid ? `/matches/${approved.matchUuid}` : undefined,
      }).catch(() => {});
    }
  });

  res.status(200).json({ success: true, message: 'Result approved and standings updated' });
});

/** PATCH /api/result/:uuid/reject — admin/moderator only; the player can resubmit. */
const rejectResult = asyncHandler(async (req, res) => {
  const submission = await resultModel.getInternalId(req.params.uuid);
  if (!submission) {
    return res.status(404).json({ success: false, message: 'Result submission not found' });
  }
  if (submission.verification_status !== 'pending') {
    return res.status(400).json({ success: false, message: `This submission was already ${submission.verification_status}` });
  }

  const reviewer = await userModel.findByUuid(req.user.uuid);
  await withTransaction(async (client) => {
    const locked = await resultModel.getInternalId(req.params.uuid, client);
    if (!locked || locked.verification_status !== 'pending') {
      const err = new Error('This submission was already reviewed. Refresh and try again.');
      err.statusCode = 409;
      throw err;
    }
    await resultModel.updateVerification(locked.id, 'rejected', reviewer.id, client);
  });

  notifyUser(submission.submitted_by, {
    type: 'result_rejected',
    title: 'Result submission rejected',
    body: 'Your submitted screenshot could not be verified. Please check the score and resubmit.',
  }).catch(() => {});

  res.status(200).json({ success: true, message: 'Result rejected' });
});

module.exports = { submitResult, listForMatch, listPending, approveResult, rejectResult };
