// =====================================================================
// FILE UPLOAD MIDDLEWARE (Multer)
// =====================================================================
// One configured multer instance per upload "purpose" (payments proof,
// avatars, match screenshots, media library...) so each gets its own
// subfolder under server/uploads/ and can have different size/type
// rules later without touching the others.
//
// Security notes:
//  - The saved extension comes from a fixed MIME allowlist, never from
//    the client's original filename. Trusting `originalname` let an
//    attacker save `evil.html` as an "image" and have Express serve it
//    as HTML (stored XSS).
//  - The declared MIME type is only a client hint, so the stored bytes
//    are also checked against known magic numbers before the request is
//    accepted (`verifyUploadSignatures`).
// =====================================================================

const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getUploadDirectory } = require('../config/storage');

const MAX_SIZE_BYTES = (Number(process.env.UPLOAD_MAX_SIZE_MB) || 10) * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ALLOWED_MEDIA_TYPES = [...ALLOWED_IMAGE_TYPES, 'video/mp4', 'video/webm'];
const MEDIA_MAX_SIZE_BYTES = (Number(process.env.MEDIA_MAX_SIZE_MB) || 50) * 1024 * 1024;

// Canonical extension per accepted MIME type. Anything not listed gets
// no extension at all, so there is no way to smuggle `.html`/`.svg`.
const EXTENSION_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function makeUploader(subfolder, allowedTypes, maxSizeBytes, storage = null) {
  const destination = path.join(getUploadDirectory(), subfolder);
  ensureDir(destination);

  const diskStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, destination),
    filename: (req, file, cb) => {
      // Random filename — never trust the client-supplied original
      // name (path traversal, collisions, or leaking local info).
      const ext = EXTENSION_BY_MIME[file.mimetype] || '';
      cb(null, `${crypto.randomUUID()}${ext}`);
    },
  });

  const fileFilter = (req, file, cb) => {
    if (!allowedTypes.includes(file.mimetype)) {
      const err = new Error(`Unsupported file type. Allowed: ${allowedTypes.join(', ')}`);
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  };

  return multer({ storage: storage || diskStorage, fileFilter, limits: { fileSize: maxSizeBytes } });
}

function makeImageUploader(subfolder) {
  return makeUploader(subfolder, ALLOWED_IMAGE_TYPES, MAX_SIZE_BYTES);
}

function makeMemoryImageUploader() {
  return makeUploader('avatars', ALLOWED_IMAGE_TYPES, MAX_SIZE_BYTES, multer.memoryStorage());
}

/**
 * Identify a file from its first bytes. Returns the MIME type or null.
 * Kept dependency-free so uploads don't depend on a native module.
 */
function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  // MP4: 4-byte box size followed by the 'ftyp' box type.
  if (buffer.length >= 8 && buffer.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4';

  // WebM/Matroska: EBML header.
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return 'video/webm';
  }

  return null;
}

function readFileHead(filePath, bytes = 32) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const read = fs.readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

function collectUploadedFiles(req) {
  if (req.file) return [req.file];
  if (Array.isArray(req.files)) return req.files;
  if (req.files && typeof req.files === 'object') {
    return Object.values(req.files).flat();
  }
  return [];
}

/** Remove a file we just wrote but are about to reject. */
function discardFile(file) {
  const target = file.path || (file.destination && file.filename
    ? path.join(file.destination, file.filename)
    : null);
  if (!target) return;
  try {
    fs.unlinkSync(target);
  } catch {
    // Best effort: a missing temp file is not worth failing the request over.
  }
}

/**
 * Verify the stored bytes match the declared MIME type. Works for both
 * disk storage (reads the first bytes back) and memory storage (checks
 * `file.buffer` before it reaches Cloudinary).
 */
function verifyUploadSignatures(req, res, next) {
  const files = collectUploadedFiles(req);
  if (!files.length) return next();

  try {
    for (const file of files) {
      const head = file.buffer || readFileHead(file.path);
      const detected = detectFileType(head);
      if (!detected || detected !== file.mimetype) {
        files.forEach(discardFile);
        return res.status(400).json({
          success: false,
          message: 'The uploaded file content does not match its declared image/video type',
        });
      }
    }
    return next();
  } catch (err) {
    files.forEach(discardFile);
    return next(err);
  }
}

/**
 * Headers applied to everything served from /uploads. A sandbox CSP
 * makes any HTML/JS that somehow reaches the folder inert, and
 * `nosniff` stops browsers from reinterpreting a file's type.
 */
function uploadSecurityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}

// One uploader per purpose:
//  - paymentProofUpload: payment screenshots (images only, 10MB default)
//  - resultScreenshotUpload: match result screenshots for OCR (images only, 10MB default)
//  - mediaUpload: tournament posters/banners/logos/gallery/video (images + video, 50MB default)
const paymentProofUpload = makeImageUploader('payments');
const resultScreenshotUpload = makeImageUploader('results');
const avatarUpload = makeMemoryImageUploader();
const mediaUpload = makeUploader('media', ALLOWED_MEDIA_TYPES, MEDIA_MAX_SIZE_BYTES);

module.exports = {
  paymentProofUpload,
  resultScreenshotUpload,
  avatarUpload,
  mediaUpload,
  verifyUploadSignatures,
  uploadSecurityHeaders,
  detectFileType,
  EXTENSION_BY_MIME,
};
