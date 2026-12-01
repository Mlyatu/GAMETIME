// =====================================================================
// SAFE UPLOAD RESPONSE HELPER
// =====================================================================
// Uploaded files must never be interpreted as active content. The
// static /uploads route already refuses the private folders, and this
// helper (used by the authenticated payment-proof / result-screenshot
// routes) does two more things:
//   1. resolves the stored URL inside the upload root, rejecting path
//      traversal;
//   2. sends the file with a sandboxing CSP and `nosniff`.
// =====================================================================

const fs = require('fs');
const path = require('path');
const { getUploadDirectory } = require('../config/storage');

const UPLOAD_URL_PREFIX = '/uploads/';

function resolveStoredUpload(storedUrl) {
  if (typeof storedUrl !== 'string' || !storedUrl.startsWith(UPLOAD_URL_PREFIX)) return null;

  const uploadRoot = path.resolve(getUploadDirectory());
  const absolute = path.resolve(uploadRoot, storedUrl.slice(UPLOAD_URL_PREFIX.length));
  if (absolute !== uploadRoot && !absolute.startsWith(`${uploadRoot}${path.sep}`)) return null;
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return null;

  return absolute;
}

function sendStoredUpload(res, storedUrl) {
  const absolute = resolveStoredUpload(storedUrl);
  if (!absolute) {
    res.status(404).json({ success: false, message: 'File not found' });
    return;
  }

  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(absolute);
}

module.exports = { resolveStoredUpload, sendStoredUpload };
