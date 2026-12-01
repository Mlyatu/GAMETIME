// =====================================================================
// AUTH TOKEN MODEL
// =====================================================================
// Handles the `auth_tokens` table: email verification tokens, password
// reset tokens, and refresh tokens. Only hashed tokens are ever stored
// (see utils/token.js) — lookups hash the incoming raw token and
// compare against the stored hash.
// =====================================================================

const { query, getClient } = require('../config/database');

/**
 * Store a new token record.
 * @param {number} userId
 * @param {string} tokenHash - SHA-256 hash of the raw token
 * @param {'email_verification'|'password_reset'|'refresh'} type
 * @param {Date} expiresAt
 */
async function createToken(userId, tokenHash, type, expiresAt) {
  const result = await query(
    `INSERT INTO auth_tokens (user_id, token_hash, type, expires_at)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [userId, tokenHash, type, expiresAt]
  );
  return result.rows[0].id;
}

/**
 * Find a still-valid (unused, unexpired) token by its hash and type.
 * Returns null if it doesn't exist, was already used, or has expired.
 */
async function findValidToken(tokenHash, type) {
  const result = await query(
    `SELECT * FROM auth_tokens
     WHERE token_hash = $1 AND type = $2 AND used_at IS NULL AND expires_at > NOW()`,
    [tokenHash, type]
  );
  return result.rows[0] || null;
}

async function findEmailVerificationToken(tokenHash) {
  const result = await query(
    `SELECT t.*, u.is_email_verified
     FROM auth_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.type = 'email_verification'`,
    [tokenHash]
  );
  return result.rows[0] || null;
}

/**
 * Atomically consume a refresh token. Two parallel requests with the
 * same token must not both succeed, so the valid row is locked, marked
 * used, and committed in one transaction. Returns the consumed row, or
 * null when the token is missing/expired/already used.
 */
async function consumeRefreshToken(tokenHash) {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const select = await client.query(
      `SELECT * FROM auth_tokens
       WHERE token_hash = $1 AND type = 'refresh' AND used_at IS NULL AND expires_at > NOW()
       FOR UPDATE`,
      [tokenHash]
    );
    if (select.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const consumed = await client.query(
      `UPDATE auth_tokens SET used_at = NOW()
       WHERE id = $1 AND used_at IS NULL
       RETURNING *`,
      [select.rows[0].id]
    );
    await client.query('COMMIT');
    return consumed.rows[0] || null;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Mark a token as used so it can't be replayed. */
async function markTokenUsed(tokenId) {
  await query('UPDATE auth_tokens SET used_at = NOW() WHERE id = $1', [tokenId]);
}

/** Invalidate all outstanding tokens of a given type for a user (e.g. on password change). */
async function invalidateUserTokens(userId, type, exceptTokenId = null) {
  await query(
    `UPDATE auth_tokens SET used_at = NOW()
     WHERE user_id = $1 AND type = $2 AND used_at IS NULL
       AND ($3::bigint IS NULL OR id <> $3::bigint)`,
    [userId, type, exceptTokenId]
  );
}

module.exports = {
  createToken,
  findValidToken,
  findEmailVerificationToken,
  consumeRefreshToken,
  markTokenUsed,
  invalidateUserTokens,
};
