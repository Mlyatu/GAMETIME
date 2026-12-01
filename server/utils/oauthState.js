// =====================================================================
// GOOGLE OAUTH STATE COOKIE
// =====================================================================
// The OAuth `state` value must be tied to the browser that started the
// flow. Keeping a process-global Map breaks as soon as the app runs on
// more than one instance and lets any visitor replay someone else's
// state. Instead we store the state in a short-lived, HttpOnly,
// SameSite=Lax cookie protected by an HMAC.
// =====================================================================

const crypto = require('crypto');

const COOKIE_NAME = 'oauth_state';
const COOKIE_PATH = '/api/auth';
const MAX_AGE_MS = 10 * 60 * 1000;

function stateSecret() {
  return process.env.JWT_SECRET || 'local-dev-oauth-state-secret';
}

function signState(state) {
  return crypto.createHmac('sha256', stateSecret()).update(state).digest('base64url');
}

function serializeState(state) {
  return `${state}.${signState(state)}`;
}

function parseCookies(header) {
  if (!header) return {};
  return header.split(';').reduce((cookies, part) => {
    const separator = part.indexOf('=');
    if (separator === -1) return cookies;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!key) return cookies;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
    return cookies;
  }, {});
}

function cookieIsSecure() {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  return process.env.NODE_ENV === 'production';
}

function setOAuthStateCookie(res, state) {
  res.cookie(COOKIE_NAME, serializeState(state), {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieIsSecure(),
    maxAge: MAX_AGE_MS,
    path: COOKIE_PATH,
  });
}

function clearOAuthStateCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieIsSecure(),
    path: COOKIE_PATH,
  });
}

/** Constant-time validation of the `state` query parameter against the signed cookie. */
function isValidOAuthState(req) {
  const state = req.query && req.query.state;
  if (typeof state !== 'string' || !state) return false;

  const raw = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (typeof raw !== 'string' || !raw) return false;

  const separator = raw.lastIndexOf('.');
  if (separator === -1) return false;
  const cookieState = raw.slice(0, separator);
  const signature = raw.slice(separator + 1);
  if (cookieState !== state) return false;

  const expected = signState(cookieState);
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

module.exports = {
  COOKIE_NAME,
  COOKIE_PATH,
  setOAuthStateCookie,
  clearOAuthStateCookie,
  isValidOAuthState,
  parseCookies,
  serializeState,
};
