// =====================================================================
// POSTGRESQL TLS CONFIGURATION
// =====================================================================
// Managed databases nearly always require TLS. Verifying the server
// certificate is non-negotiable: `rejectUnauthorized: false` silently
// accepts any certificate and makes the DB connection trivial to
// intercept. Supply the provider's CA certificate via DB_CA (inline,
// with \n escapes) or DB_CA_PATH (path to a .pem file).
// =====================================================================

const fs = require('fs');

function readCertificateAuthority() {
  if (process.env.DB_CA && process.env.DB_CA.trim()) {
    return process.env.DB_CA.replace(/\\n/g, '\n').trim();
  }

  const caPath = process.env.DB_CA_PATH && process.env.DB_CA_PATH.trim();
  if (caPath && fs.existsSync(caPath)) {
    return fs.readFileSync(caPath, 'utf8');
  }

  return null;
}

/**
 * @returns {false|{ca?: string, rejectUnauthorized: true}}
 */
function getDatabaseSslConfig() {
  if (process.env.DB_SSL !== 'true') return false;

  const ca = readCertificateAuthority();
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: true };
}

module.exports = { getDatabaseSslConfig, readCertificateAuthority };
