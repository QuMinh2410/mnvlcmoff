// Downloads the public asset build of play.volamcm.com ("Võ Lâm Chi Mệnh") and unpacks it into the
// git-ignored resolved-data/volamcm-licensed/raw/<sha>/. Used with the operator's permission for this
// offline build only; see docs/VOLAMCM-SOURCE.md. Nothing it writes may be committed.
//
// Usage: node server/scripts/volamcm-extract.cjs [--groups=a,b|--all] [--tables=<dir>] [--concurrency=N]
//   --groups=   pak/loose groups of the manifest to unpack (default: boot,scene-meta,goods-ico,
//               skill-ico-small,small-fx; the loose avatar/map groups are GBs and art only)
//   --tables=   a directory of plain data tables (task-table.json, ...) supplied by the operator;
//               they are copied to raw/<sha>/tables/ for the importers
//   Only what the site serves to an anonymous browser is requested: no login, no account, no API.
//   At most 4 requests run at once, each retried with exponential backoff.
//
// How the build is laid out (read from the site's own code, build bdb3a6e6):
//   index.html -> app/<hash>.js (the client) and asset-sw.js (the service worker that serves /assets/*).
//   version.json {sha, deployId, guardTag}. asset-sw.js carries {bootstrapCdns, channel, publicKey}.
//   <cdn>channels/<channel>.json is a pointer {seq, version, manifest, manifestSha256, sig}; sig is an
//     ECDSA P-256/SHA-256 signature (raw r||s, base64) over the canonical JSON (sorted keys) of the
//     pointer without sig, checked against publicKey.
//   <cdn>m/<sha256>.json is the manifest: {cdns, groups[]}. A group matches asset paths by glob and is
//     either kind "pak" (shards p/<sha256>.vpk, shard = fnv1a64(path) % shards) or "loose"
//     (index i/<sha256>.json.gz -> o/<xx>/<sha256>.<ext>). Every object is checked by sha256.
//   VPK1 pak: "VPK1", u32le count, u32le tableEnd (= 12 + 20*count), then count entries of
//     {u64le fnv1a64(path), u32le off, u32le len, u32le flags} sorted by hash, then the data.
//     flags bit 0 = the entry is gzip. There is no encryption in the paks; paths are only hashed,
//     so names are recovered by hashing candidates (see nameCandidates).
//   The gameplay tables (task-table.json, npc-table.json, goods-table.json, ...) are excluded from every
//     group (boot group `except`) and ship in a sealed pack app/<hash>.vdp ("VDP1", then the guard
//     tag). The client gets its content key from the guard API (POST /v1/data-key with an ECDH
//     client key and a grant that /v1/auth issues to a logged-in session). That needs an account, so
//     this script records the pack (size, sha256, header, table names) and does not open it.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../..');
const SITE = 'https://play.volamcm.com/';
const OUT = path.join(ROOT, 'resolved-data/volamcm-licensed');
const DEFAULT_GROUPS = ['boot', 'scene-meta', 'goods-ico', 'skill-ico-small', 'small-fx'];
const UA = 'Mozilla/5.0 (offline-build extractor)';

// ---------- formats ----------
function fnv1a64(s) {
  let h = 0xcbf29ce484222325n;
  for (const b of Buffer.from(s, 'utf8')) { h ^= BigInt(b); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h;
}
const hashHex = s => fnv1a64(s).toString(16).padStart(16, '0');
function readVpk(buf) {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'VPK1') throw Error('vpk: bad magic');
  const n = buf.readUInt32LE(4), end = buf.readUInt32LE(8);
  if (end !== 12 + 20 * n) throw Error('vpk: bad table end');
  const out = [];
  let expect = end;
  for (let i = 0; i < n; i++) {
    const c = 12 + i * 20, e = { hash: buf.readBigUInt64LE(c), off: buf.readUInt32LE(c + 8), len: buf.readUInt32LE(c + 12), flags: buf.readUInt32LE(c + 16) };
    if (e.off !== expect || e.off + e.len > buf.length || (e.flags & ~1)) throw Error('vpk: bad entry ' + i);
    expect = e.off + e.len;
    const raw = buf.subarray(e.off, e.off + e.len);
    out.push({ hash: e.hash.toString(16).padStart(16, '0'), data: e.flags & 1 ? zlib.gunzipSync(raw) : Buffer.from(raw) });
  }
  if (expect !== buf.length) throw Error('vpk: trailing bytes');
  return out;
}
function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}
async function verifyPointer(pointer, publicKeyB64) {
  const { sig, ...rest } = pointer;
  const key = await crypto.webcrypto.subtle.importKey('raw', Buffer.from(publicKeyB64, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return crypto.webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sig, 'base64'), Buffer.from(canonicalJson(rest)));
}
// javascript-obfuscator "base64" string tables (lowercase-first alphabet), as in the client's chunks.
const ALPHA = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=';
function deobfuscate(s) {
  let bytes = '', bc = 0, bs = 0;
  for (const ch of s) {
    const i = ALPHA.indexOf(ch);
    if (i < 0 || i === 64) continue;
    bs = bc % 4 ? bs * 64 + i : i;
    if (bc++ % 4) bytes += String.fromCharCode(255 & bs >> (-2 * bc & 6));
  }
  return Buffer.from(bytes, 'latin1').toString('utf8');
}
function sniff(data) {
  const h = data.subarray(0, 8).toString('latin1');
  if (h.startsWith('\x89PNG')) return 'png';
  if (h.startsWith('\xff\xd8')) return 'jpg';
  if (h.startsWith('RIFF')) return 'webp';
  if (h.startsWith('\x00\x01\x00\x00') || h.startsWith('OTTO')) return 'ttf';
  if (h.startsWith('wOF2')) return 'woff2';
  if (/^\s*[[{]/.test(h)) return 'json';
  return 'bin';
}

// ---------- network ----------
async function get(url, { tries = 5, expectSha } = {}) {
  let last;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(120000) });
      if (r.status === 404 || r.status === 401 || r.status === 403) throw Object.assign(Error(`HTTP ${r.status} ${url}`), { fatal: true });
      if (!r.ok) throw Error(`HTTP ${r.status} ${url}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (expectSha && crypto.createHash('sha256').update(buf).digest('hex') !== expectSha) throw Error('sha256 mismatch ' + url);
      return buf;
    } catch (e) {
      last = e;
      if (e.fatal) throw e;
      await new Promise(f => setTimeout(f, Math.min(10000, 500 * 2 ** attempt) * (0.5 + Math.random() / 2)));
    }
  }
  throw last;
}
function pool(limit) {
  let active = 0; const queue = [];
  const next = () => { if (active >= limit || !queue.length) return; active++; const { fn, ok, no } = queue.shift(); fn().then(ok, no).finally(() => { active--; next(); }); };
  return fn => new Promise((ok, no) => { queue.push({ fn, ok, no }); next(); });
}

// ---------- names ----------
// Paths are hashed in the paks, so names come from what the client itself refers to, plus the
// numbered families the client builds at run time ("/goods-ico/icon_" + id + ".jpg", ...).
function nameCandidates(appStrings, files) {
  const c = new Set();
  for (const s of appStrings) {
    const t = s.replace(/^\.?\/+/, '').replace(/^assets\//, '');
    if (/^[\w.@/-]+\.(json|png|jpg|webp|ttf|otf|woff2?|atlas|fnt|mp3|ogg)$/i.test(t)) { c.add(t); c.add('ui/' + t); c.add('fonts/' + t); }
  }
  for (const f of files) {
    try {
      const j = JSON.parse(f.data);
      if (j && typeof j.name === 'string' && j.tileSize) c.add(`map/${j.name}/meta.json`);
      if (j && typeof j.id === 'string' && j.family) c.add(`avatar/${j.id}/manifest.json`);
    } catch {}
  }
  for (let n = 0; n < 100000; n++) {
    c.add(`goods-ico/icon_${n}.jpg`); c.add(`goods-ico/icon_${n}.png`);
    c.add(`skill-ico/ico_jpg/icon_${n}.jpg`); c.add(`skill-ico/ico_big/ico${n}.png`);
  }
  return c;
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const a = args.find(x => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
  const limit = pool(Math.max(1, Math.min(4, Number(opt('concurrency', 4)) || 4)));

  const version = JSON.parse(await get(SITE + 'version.json'));
  const sha = String(version.sha);
  if (!/^[0-9a-f]{6,40}$/.test(sha)) throw Error('unexpected version.json sha ' + sha);
  const dir = path.join(OUT, 'raw', sha);
  fs.mkdirSync(dir, { recursive: true });
  const save = (rel, data) => { const f = path.join(dir, rel); if (!f.startsWith(dir + path.sep)) throw Error('bad path ' + rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
  console.log(`build ${sha} (${version.deployId}), guard ${version.guardTag}`);

  const html = (await get(SITE)).toString('utf8');
  const appPath = /<script[^>]+src="\.\/(app\/[\w-]+\.js)"/.exec(html)?.[1];
  const sw = (await get(SITE + 'asset-sw.js')).toString('utf8');
  const notice = /^\/\*!([\s\S]*?)\*\//.exec(sw)?.[1].trim() || '';
  const cfg = /var u=(\{build:[\s\S]*?budgetBytes:\d+\})/.exec(sw)?.[1];
  if (!appPath || !cfg) throw Error('index.html or asset-sw.js layout changed');
  const config = Function('return ' + cfg)();
  const app = (await get(SITE + appPath)).toString('utf8');
  save('site/version.json', JSON.stringify(version, null, 1));
  save('site/notice.txt', notice + '\n');

  const cdn = config.bootstrapCdns[0];
  const pointerBuf = await get(`${cdn}channels/${config.channel}.json`);
  const pointer = JSON.parse(pointerBuf);
  if (!await verifyPointer(pointer, config.publicKey)) throw Error('pointer signature does not verify');
  if (pointer.manifest !== `m/${pointer.manifestSha256}.json`) throw Error('pointer manifest key');
  const manifestBuf = await get(cdn + pointer.manifest, { expectSha: pointer.manifestSha256 });
  const manifest = JSON.parse(manifestBuf);
  save('site/pointer.json', pointerBuf); save('site/manifest.json', manifestBuf);
  const base = manifest.cdns.sort((a, b) => a.prio - b.prio)[0]?.base || cdn;
  console.log(`manifest ${manifest.version} (${manifest.groups.length} groups), pointer signature ok`);

  // Strings the client refers to: plain literals and the obfuscated tables.
  const appStrings = new Set();
  for (const m of app.matchAll(/["'`]([^"'`\n\\]{3,200})["'`]/g)) {
    appStrings.add(m[1]);
    if (/^[A-Za-z0-9+/]{4,}$/.test(m[1])) { try { const d = deobfuscate(m[1]); if (/^[\x20-\x7e]+$/.test(d)) appStrings.add(d); } catch {} }
  }

  const wanted = args.includes('--all') ? manifest.groups.map(g => g.id) : opt('groups', DEFAULT_GROUPS.join(',')).split(',');
  const groups = [];
  const files = [];
  for (const g of manifest.groups.filter(g => wanted.includes(g.id))) {
    const entries = [];
    if (g.kind === 'pak') {
      await Promise.all(g.paks.map(p => limit(async () => entries.push(...readVpk(await get(base + p.k, { expectSha: p.sha256 }))))));
    } else {
      const idxRefs = g.idx ? [g.idx] : Object.values(g.idxs || {});
      for (const ref of idxRefs) {
        const idx = JSON.parse(zlib.gunzipSync(await get(base + ref.k, { expectSha: ref.sha256 })));
        await Promise.all(Object.entries(idx.entries).map(([hash, [osha, , flags]]) => limit(async () => {
          const key = `o/${osha.slice(0, 2)}/${osha}`;
          // Loose objects carry the path's extension; try the bare key, then common ones.
          let buf;
          for (const ext of ['', '.json', '.png', '.jpg', '.webp', '.mp3', '.ogg', '.tsze', '.atlas']) { try { buf = await get(base + key + ext, { expectSha: osha, tries: 3 }); break; } catch (e) { if (!e.fatal) throw e; } }
          if (buf) entries.push({ hash, data: flags & 1 ? zlib.gunzipSync(buf) : buf });
        })));
      }
    }
    groups.push({ id: g.id, kind: g.kind, entries: entries.length });
    for (const e of entries) files.push({ group: g.id, ...e });
    console.log(`  ${g.id}: ${entries.length} entries`);
  }

  const byHash = new Map();
  for (const name of nameCandidates(appStrings, files)) byHash.set(hashHex(name), name);
  const listing = [];
  for (const f of files) {
    const name = byHash.get(f.hash);
    const rel = name ? 'assets/' + name : `unnamed/${f.group}/${f.hash}.${sniff(f.data)}`;
    save(rel, f.data);
    listing.push({ group: f.group, hash: f.hash, path: rel, bytes: f.data.length });
  }

  // The sealed table pack: recorded, not opened (see the header comment).
  const vdp = /new URL\("([\w-]+\.vdp)",import\.meta\.url\)\.href,buildId:(\d+)/.exec(app);
  const generic = new Set(['index.json', 'cdn-manifest.json', 'avatar-variants.json', 'watermark.json', 'upstream-version.json']);
  const tableNames = (manifest.groups.find(g => g.id === 'boot')?.except || []).filter(n => /^[\w-]+\.json$/.test(n) && !generic.has(n));
  let sealed = null;
  if (vdp) {
    const buf = await get(SITE + 'app/' + vdp[1]);
    save('sealed/' + vdp[1], buf);
    sealed = { file: 'app/' + vdp[1], bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), magic: buf.toString('latin1', 0, 4),
      guardTag: buf.subarray(4, 8).toString('hex'), buildId: +vdp[2], opened: false,
      reason: 'The content key is released only by the guard API (/v1/data-key) to a grant issued after game login; no anonymous path exists.' };
  }
  const supplied = opt('tables');
  const tables = tableNames.map(name => ({ name, status: 'sealed' }));
  if (supplied) {
    for (const t of tables) {
      const f = path.join(path.resolve(supplied), t.name);
      if (!fs.existsSync(f)) continue;
      JSON.parse(fs.readFileSync(f, 'utf8'));
      save('tables/' + t.name, fs.readFileSync(f)); t.status = 'supplied';
    }
  }
  const inventory = { source: SITE, sha, deployId: version.deployId, guardTag: version.guardTag, manifest: manifest.version, extractId: manifest.extractId,
    extractedAt: new Date().toISOString(), notice, groups, named: listing.filter(f => f.path.startsWith('assets/')).length, unnamed: listing.filter(f => !f.path.startsWith('assets/')).length,
    sealed, tables, files: listing };
  save('inventory.json', JSON.stringify(inventory, null, 1));
  fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify({ sha, raw: path.relative(OUT, dir).replace(/\\/g, '/') }, null, 1));
  console.log(`files: ${inventory.named} named, ${inventory.unnamed} unnamed`);
  console.log('tables: ' + tables.map(t => `${t.name} (${t.status})`).join(', '));
  if (sealed) console.log(`sealed pack ${sealed.file}: ${sealed.bytes} bytes, ${sealed.magic} guard ${sealed.guardTag}, not opened`);
}

module.exports = { fnv1a64, hashHex, readVpk, canonicalJson, verifyPointer, deobfuscate };
if (require.main === module) main().catch(e => { console.error(e.stack || e); process.exit(1); });
