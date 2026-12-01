// =====================================================================
// EXPRESS APP CONFIGURATION
// =====================================================================
// This file builds and configures the Express `app` object only.
// It does NOT call app.listen() — that lives in server.js, which also
// wires up Socket.io on top of the same HTTP server. Keeping them
// separate makes the app importable/testable without opening a real
// network port (useful for future automated tests).
// =====================================================================

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const compression = require('compression');
const path = require('path');
const fs = require('fs');

const { generalLimiter } = require('./middleware/rateLimiter');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');
const { testConnection } = require('./config/database');
const { getUploadDirectory } = require('./config/storage');
const { isAllowedOrigin } = require('./config/cors');
const { collectInlineScriptHashes } = require('./config/csp');
const { uploadSecurityHeaders } = require('./middleware/upload');

const app = express();

// Only trust X-Forwarded-For when the app really sits behind a known
// number of proxies. Hard-coding `1` lets a direct client spoof its IP
// (and therefore dodge per-IP rate limits) if no proxy is present.
if (process.env.TRUST_PROXY !== undefined) {
  const raw = String(process.env.TRUST_PROXY).trim();
  if (/^\d+$/.test(raw)) app.set('trust proxy', Number(raw));
  else if (raw === 'true') app.set('trust proxy', true);
  else app.set('trust proxy', false);
} else {
  app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
}

// Inline <script> blocks are hashed at startup so `'unsafe-inline'` is
// not needed (and XSS payloads injected into the page cannot execute).
const inlineScriptHashes = collectInlineScriptHashes();

// ---------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------
// Helmet sets a batch of protective HTTP headers (X-Content-Type-Options,
// X-Frame-Options, HSTS, etc.). crossOriginResourcePolicy is relaxed
// so uploaded images/media can be embedded by the frontend, which may
// be served from a different origin during development.
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // No 'unsafe-inline': only the exact inline blocks shipped with
        // the site (hash-pinned above) plus same-origin/CDN scripts run.
        scriptSrc: ["'self'", 'https://cdnjs.cloudflare.com', ...inlineScriptHashes],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://cdnjs.cloudflare.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com'],
        connectSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
      },
    },
  })
);

// ---------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------
// Only the configured CLIENT_URL is allowed to call this API with
// credentials (cookies/auth headers). Wildcard origins are avoided
// deliberately since this API handles authenticated requests.
app.use(
  cors({
    origin: isAllowedOrigin,
    credentials: true,
  })
);

// ---------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------
// Access logs go to both the console (for local dev) and a rotating
// file under server/logs (for production debugging).
const logsDir = path.join(__dirname, 'logs');
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}
const accessLogStream = fs.createWriteStream(path.join(logsDir, 'access.log'), { flags: 'a' });

morgan.token('safe-url', (req) => (req.originalUrl || req.url).replace(/([?&]token=)[^&]*/gi, '$1[REDACTED]'));
morgan.token('safe-referrer', (req) => (req.headers.referer || '-').replace(/([?&]token=)[^&]*/gi, '$1[REDACTED]'));
app.use(morgan(':method :safe-url :status :response-time ms - :res[content-length]'));
app.use(
  morgan(
    ':remote-addr - :remote-user [:date[clf]] ":method :safe-url HTTP/:http-version" :status :res[content-length] ":safe-referrer" ":user-agent"',
    { stream: accessLogStream }
  )
);

// ---------------------------------------------------------------------
// Body parsing & compression
// ---------------------------------------------------------------------
app.use(express.json({ limit: '2mb' }));               // parses application/json bodies
app.use(express.urlencoded({ extended: true }));       // parses form submissions
app.use(compression());                                // gzip responses

// ---------------------------------------------------------------------
// Static file serving (uploads)
// ---------------------------------------------------------------------
// Only public media is served straight from disk. Payment proofs,
// match screenshots, and avatars are private: they are streamed by
// authenticated, ownership-checked API routes instead.
const PRIVATE_UPLOAD_FOLDERS = new Set(['payments', 'results', 'avatars']);

app.use(
  '/uploads',
  (req, res, next) => {
    const folder = req.path.split('/').filter(Boolean)[0];
    if (PRIVATE_UPLOAD_FOLDERS.has(folder)) {
      return res.status(404).json({ success: false, message: 'Not found' });
    }
    return next();
  },
  uploadSecurityHeaders,
  express.static(getUploadDirectory(), { index: false, dotfiles: 'deny' })
);

// ---------------------------------------------------------------------
// Rate limiting (applied globally; stricter limiter is added per-route
// in routes/auth.routes.js once auth endpoints exist in Step 4)
// ---------------------------------------------------------------------
app.use(generalLimiter);

// ---------------------------------------------------------------------
// Health check — used by uptime monitors / load balancers
// ---------------------------------------------------------------------
app.get('/health', async (req, res) => {
  let db = 'ok';
  try {
    await testConnection();
  } catch {
    db = 'down';
  }
  const status = db === 'ok' ? 200 : 503;
  res.status(status).json({ success: db === 'ok', db, message: 'EFootball Arena API is running' });
});

// ---------------------------------------------------------------------
// API routes
// ---------------------------------------------------------------------
app.use('/api/auth', require('./routes/auth.routes'));
app.use('/api/admin', require('./routes/admin.routes'));
app.use('/api/player', require('./routes/player.routes'));
app.use('/api/team', require('./routes/team.routes'));
app.use('/api/tournament', require('./routes/tournament.routes'));
app.use('/api/match', require('./routes/match.routes'));
app.use('/api/payment', require('./routes/payment.routes'));
app.use('/api/chat', require('./routes/chat.routes'));
app.use('/api/notification', require('./routes/notification.routes'));
app.use('/api/result', require('./routes/result.routes'));
app.use('/api/media', require('./routes/media.routes'));
app.use('/api/report', require('./routes/report.routes'));
app.use('/api/upload', require('./routes/upload.routes'));

// Route modules below are mounted here as they're built in later steps:
//   app.use('/api/admin', require('./routes/admin.routes'));
//   app.use('/api/settings', require('./routes/settings.routes'));

// ---------------------------------------------------------------------
// 404 + centralized error handling — must be registered last, in order
// ---------------------------------------------------------------------

// Serve frontend static files
app.use(express.static(path.join(__dirname, '../client')));

// Kwa SPA / direct page access
app.get('*', (req, res, next) => {
  // Usizuie API routes
  if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.startsWith('/socket')) {
    return next();
  }
  res.sendFile(path.join(__dirname, '../client/index.html'));
});


app.use(notFound);
app.use(errorHandler);

module.exports = app;
