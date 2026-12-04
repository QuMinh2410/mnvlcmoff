// Runtime record of /cdn paths the mirror did not have (docs/ASSET-AUDIT.md "Runtime capture").
// app.cjs calls record() for every MISS it answers 404 and for every file it had to fetch from the
// original CDN on demand. record() only touches a Map; the file is rewritten in batches on a timer
// (and once more at shutdown), never from the request path. Paths are deduplicated: one row per
// path with the kind, a count and the first/last time seen.
//
//   kind "miss"    answered 404 (OFFLINE=1, or the CDN did not have it either)
//   kind "fetched" fetched from the CDN and cached into the mirror
//
// `node server/scripts/fetch-assets.cjs --from-misses` downloads the rows still missing locally.
// Env: CDN_MISS_LOG=<file> (default resolved-data/cdn-runtime-misses.json; "0" disables),
//      CDN_MISS_FLUSH_MS (default 5000).
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FILE = path.resolve(__dirname, '../../../resolved-data/cdn-runtime-misses.json');
const ABOUT = 'CDN paths the running server did not find in the mirror (server/src/assets/miss-log.cjs). '
  + 'kind "miss" = answered 404, "fetched" = fetched on demand. Download with fetch-assets.cjs --from-misses.';
const MAX_PATHS = 50000;

function readRows(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j && typeof j.paths === 'object' && j.paths ? j.paths : {};
  } catch { return {}; }
}

function createMissLog({ file = DEFAULT_FILE, flushMs = 5000, now = () => new Date().toISOString() } = {}) {
  if (!file) return { record() {}, flush: async () => {}, close() {}, rows: () => ({}), enabled: false };
  const rows = readRows(file);
  const pending = new Map();
  let writing = null;

  function record(rel, kind) {
    if (typeof rel !== 'string' || !rel || rel.length > 400) return;
    rel = rel.replace(/^\/+/, '');
    const row = pending.get(rel);
    if (row) { row.count++; row.last = now(); if (kind === 'fetched') row.kind = kind; return; }
    if (pending.size >= MAX_PATHS) return;
    const t = now();
    pending.set(rel, { kind, count: 1, first: t, last: t });
  }
  function merge() {
    for (const [rel, r] of pending) {
      const old = rows[rel];
      if (!old && Object.keys(rows).length >= MAX_PATHS) continue;
      rows[rel] = old
        ? { kind: r.kind === 'fetched' ? 'fetched' : old.kind, count: (old.count || 0) + r.count, first: old.first || r.first, last: r.last }
        : r;
    }
    pending.clear();
  }
  const body = () => {
    const sorted = {};
    for (const k of Object.keys(rows).sort()) sorted[k] = rows[k];
    return JSON.stringify({ about: ABOUT, paths: sorted }, null, 1) + '\n';
  };
  // Batched, asynchronous write: temp file then rename, one write in flight at a time.
  async function flush() {
    if (writing) await writing;
    if (!pending.size) return;
    merge();
    const text = body();
    writing = (async () => {
      try {
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file + '.tmp', text);
        await fs.promises.rename(file + '.tmp', file);
      } catch (e) { console.error('cdn miss log', e.code || e.message); }
    })();
    await writing;
    writing = null;
  }
  const timer = setInterval(() => { flush(); }, Math.max(50, flushMs));
  timer.unref();
  // Shutdown: one synchronous write so the last batch is not lost.
  function close() {
    clearInterval(timer);
    if (!pending.size) return;
    merge();
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body()); } catch (e) { console.error('cdn miss log', e.code || e.message); }
  }
  return { record, flush, close, rows: () => ({ ...rows }), pending: () => pending.size, enabled: true };
}

function fromEnv(env = process.env) {
  const v = env.CDN_MISS_LOG;
  return createMissLog({ file: v === '0' ? null : v || DEFAULT_FILE, flushMs: Number(env.CDN_MISS_FLUSH_MS) || 5000 });
}

module.exports = { createMissLog, fromEnv, readRows, DEFAULT_FILE };
