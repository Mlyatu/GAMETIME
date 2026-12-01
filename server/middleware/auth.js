// =====================================================================
// AUTHENTICATION MIDDLEWARE
// =====================================================================
// Verifies the Bearer access token on protected routes and then loads
// the account from the database. A valid JWT is only proof of *who*
// signed in — it does not prove the account still exists, is still
// active, or still has the role it had when the token was issued.
// Access tokens are short-lived, but this check closes the window
// completely: a deleted, suspended, or demoted user loses access on
// their very next request instead of when the token expires.
// =====================================================================

const { verifyAccessToken } = require('../utils/jwt');
const userModel = require('../models/user.model');

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }

  const token = authHeader.split(' ')[1];

  let decoded;
  try {
    decoded = verifyAccessToken(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Session expired, please log in again' });
    }
    return res.status(401).json({ success: false, message: 'Invalid authentication token' });
  }

  try {
    const user = await userModel.findAuthContext(decoded.sub);
    if (!user) {
      return res.status(401).json({ success: false, message: 'Account no longer exists' });
    }
    if (user.status !== 'active') {
      return res.status(403).json({
        success: false,
        code: `ACCOUNT_${String(user.status).toUpperCase()}`,
        message: `Your account is ${user.status}. Contact support for help.`,
      });
    }

    req.user = {
      id: user.id,
      uuid: user.uuid,
      role: user.role,
      username: user.username,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = requireAuth;
