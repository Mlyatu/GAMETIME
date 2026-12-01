// =====================================================================
// CONTENT-SECURITY-POLICY HELPERS
// =====================================================================
// The frontend is plain static HTML with a handful of small inline
// <script> blocks (no build step). `'unsafe-inline'` in script-src is
// therefore the single biggest XSS amplifier: any HTML injection that
// lands on the page can run script. Instead of rewriting every page, we
// hash each inline block at startup and allow exactly those hashes.
//
// Note: the hash is over the exact text between the tags, so changing
// an inline script automatically changes its hash on the next restart.
// At deploy time a restart always follows, so the CSP stays in sync.
// =====================================================================

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CLIENT_DIR = path.resolve(__dirname, '..', '..', 'client');
const INLINE_SCRIPT_PATTERN = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

function listHtmlFiles(directory) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') return [];
      return listHtmlFiles(absolute);
    }
    return /\.html$/i.test(entry.name) ? [absolute] : [];
  });
}

/** SHA-256 hashes of every inline (src-less, non-empty) script block. */
function collectInlineScriptHashes(directory = CLIENT_DIR) {
  if (!fs.existsSync(directory)) return [];

  const hashes = new Set();
  for (const file of listHtmlFiles(directory)) {
    const html = fs.readFileSync(file, 'utf8');
    INLINE_SCRIPT_PATTERN.lastIndex = 0;
    let match;
    while ((match = INLINE_SCRIPT_PATTERN.exec(html)) !== null) {
      const attributes = match[1] || '';
      const body = match[2] || '';
      if (/\bsrc\s*=/i.test(attributes) || body.trim() === '') continue;
      const digest = crypto.createHash('sha256').update(body, 'utf8').digest('base64');
      hashes.add(`'sha256-${digest}'`);
    }
  }
  return [...hashes];
}

module.exports = { collectInlineScriptHashes, CLIENT_DIR };
