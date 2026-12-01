// =====================================================================
// ROLE-BASED ACCESS CONTROL
// =====================================================================
// Use after requireAuth (which sets req.user). requireRole('admin')
// restricts a route to admins only; requireRole('admin', 'moderator')
// allows either. requireAuth already reloads the account (role and
// status) from the database on every request, so the role here is never
// stale — a demoted admin loses access immediately.
// =====================================================================

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      // Should never happen if requireAuth ran first, but fail safe.
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action',
      });
    }

    return next();
  };
}

module.exports = requireRole;
