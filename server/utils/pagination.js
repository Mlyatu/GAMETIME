// =====================================================================
// PAGINATION HELPERS
// =====================================================================
// Request validation already rejects bad `page`/`limit` values on the
// routes that declare it, but every model should still guard itself:
// a huge or negative limit turns into a very expensive query (or a
// negative OFFSET, which PostgreSQL rejects) if a new route forgets
// the validator. `normalizePagination` clamps everything to safe bounds.
// =====================================================================

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function toPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * @param {*} page  - requested 1-based page (anything parseable as an int)
 * @param {*} limit - requested page size
 * @param {{defaultLimit?: number, maxLimit?: number}} [options]
 * @returns {{page: number, limit: number, offset: number}}
 */
function normalizePagination(page, limit, { defaultLimit = DEFAULT_LIMIT, maxLimit = MAX_LIMIT } = {}) {
  const safeLimit = Math.min(toPositiveInt(limit, defaultLimit), maxLimit);
  const safePage = toPositiveInt(page, 1);
  return {
    page: safePage,
    limit: safeLimit,
    offset: (safePage - 1) * safeLimit,
  };
}

module.exports = { normalizePagination, toPositiveInt, DEFAULT_LIMIT, MAX_LIMIT };
