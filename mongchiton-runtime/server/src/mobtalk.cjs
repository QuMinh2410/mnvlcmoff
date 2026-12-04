// Monster speech bubbles: the line tables the client reads, merged with local lines. See docs/MOBTALK.md.
//
// How the client shows a bubble (build 7c1bebf98598, decoded string tables):
//   - main.js scene: `mobTalks = new Map()` (cfgId -> string[]). data/mobs.json fills it from
//     `talks[cfgId]` (indices into `says`) unconditionally; data/mobtalk.json adds an entry only for a
//     cfgId that is not there yet. So for the 160 cfgIds of mobs.json `talks`, mobtalk.json is ignored.
//   - It never picks a line itself. The server sends MonsterSay 0x339 (825): u32 entityId, u8 index
//     (chunk-RULH24N7). scene.mobSay(id, index) looks up the monster (kind 3) by entity id, takes
//     mobTalks.get(cfgId)[index - 1] (cfgId from the S103 entity data) and, unless it is undefined or
//     '', shows it with entity.say() for sayMs = 8000 ms (chunk-VQU7IAVJ, cut at the first newline).
//
// So this module does two things:
//   1. Serve the tables. A merged data/mobtalk.json (every monster cfgId the server can spawn, each
//      array weighted to the poolA/rest mix by duplication, see weigh()) is re-encrypted with the
//      client's own resenc scheme and served at that file's .vres path; data/mobs.json is served with
//      `talks: {}` so its precedence does not hide the merged lines (`types` and `says` unchanged).
//      Both or neither: if anything fails, a warning is logged once and both originals are served.
//   2. Give gameplay/mob-speech.cjs the table the client will hold, so it sends valid indices.
// MOBTALK_EXTRA=0 (or CLIENT_PATCHES=0) serves the original bytes untouched; monsters then speak only
// their original lines.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const resenc = require('./assets/resenc.cjs');

const ROOT = path.resolve(__dirname, '../..');
const BUILD_DIR = 'v/7c1bebf98598/';
const MAX_LINES = 255; // MonsterSay carries a u8 1-based index
const TOLERANCE = 0.01; // largest accepted |poolA share - shareA| before the arrays may grow

const isLine = (s) => typeof s === 'string' && s.trim() !== '';
const unique = (list) => [...new Set(list.filter(isLine))];

// The content file (server/data/mobtalk-extra.json). Throws on a malformed file.
function loadExtra(file) {
  const x = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof x.shareA !== 'number' || !(x.shareA >= 0 && x.shareA <= 1)) throw Error('shareA phải là số trong 0..1');
  for (const k of ['poolA', 'poolB'])
    if (!Array.isArray(x[k]) || !x[k].every((s) => typeof s === 'string')) throw Error(k + ' phải là mảng chuỗi');
  return { shareA: x.shareA, poolA: unique(x.poolA), poolB: unique(x.poolB) };
}

// Weight one cfgId's array: `a` (poolA) should be about `share` of a uniform pick, `b` (the
// monster's original lines plus poolB) the rest. Every line of `a` appears rA times, every line of
// `b` rB times, with total = rA*|a| + rB*|b| <= 255. Among all such (rA, rB >= 1) take the smallest
// total whose poolA share rA*|a|/total is within TOLERANCE of `share`; if none is, the one with the
// smallest error. The copies are interleaved evenly (error diffusion), not grouped.
function weigh(a, b, share, max = MAX_LINES) {
  a = unique(a); b = unique(b);
  if (!a.length || share <= 0) return { lines: b.slice(0, max), rA: 0, rB: b.length ? 1 : 0 };
  if (!b.length || share >= 1) return { lines: a.slice(0, max), rA: 1, rB: 0 };
  let best = null;
  for (let rA = 1; rA * a.length + b.length <= max; rA++) {
    for (let rB = 1; rA * a.length + rB * b.length <= max; rB++) {
      const total = rA * a.length + rB * b.length, err = Math.abs((rA * a.length) / total - share);
      const key = err <= TOLERANCE + 1e-12 ? [0, total, err] : [1, err, total];
      if (!best || key[0] < best.key[0] || (key[0] === best.key[0] && (key[1] < best.key[1] || (key[1] === best.key[1] && key[2] < best.key[2]))))
        best = { rA, rB, key };
    }
  }
  if (!best) return { lines: [...a, ...b].slice(0, max), rA: 1, rB: 1 }; // more distinct lines than an index can reach
  const A = Array.from({ length: best.rA * a.length }, (_, i) => a[i % a.length]);
  const B = Array.from({ length: best.rB * b.length }, (_, i) => b[i % b.length]);
  const total = A.length + B.length, lines = [];
  for (let i = 0, ia = 0, ib = 0; i < total; i++) {
    if (Math.floor(((i + 1) * A.length) / total) > ia) lines.push(A[ia++]);
    else lines.push(B[ib++]);
  }
  return { lines, rA: best.rA, rB: best.rB };
}

// cfgId -> string[] exactly as the client builds mobTalks from the two original tables.
function clientTable(mobs, mobtalk) {
  const table = new Map();
  if (mobs && mobs.says && mobs.talks)
    for (const id of Object.keys(mobs.talks)) table.set(Number(id), mobs.talks[id].map((i) => mobs.says[i]));
  for (const [id, lines] of Object.entries(mobtalk || {}))
    if (Array.isArray(lines) && !table.has(Number(id))) table.set(Number(id), lines.map(String));
  return table;
}

// Every monster cfgId the server can spawn on any map (a superset: gameplay/monsters.cjs and
// reference-packs.cjs draw their rows from these same tables, dungeon floors included, and the
// play.volamcm.com points also cover the newer build's scene layer).
function spawnableCfgIds(root = ROOT) {
  const read = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  const ids = new Set();
  for (const row of Object.values(read('resolved-data/original-monsters.json').scenes).flat())
    if (row.cfgId > 0 && row.model > 0 && row.maxHp > 0) ids.add(row.cfgId);
  for (const spot of read('resolved-data/original-monster-spots.json').spots) if (spot.monsterID > 0) ids.add(spot.monsterID);
  const models = read('resolved-data/volamcm/monster-models.json');
  for (const list of Object.values(read('resolved-data/volamcm/monster-points.json')))
    for (const p of list) if (Number.isInteger(p.monsterId) && models[p.monsterId]?.avatarId > 0 && models[p.monsterId].hp > 0) ids.add(p.monsterId);
  return ids;
}

// The merged mobtalk.json: one entry per cfgId of `cfgIds` and of the original table.
function buildMerged(original, cfgIds, extra) {
  const ids = [...new Set([...cfgIds, ...original.keys()])].sort((x, y) => x - y);
  const merged = {};
  for (const id of ids) merged[id] = weigh(extra.poolA, [...(original.get(id) || []), ...extra.poolB], extra.shareA).lines;
  return merged;
}

function createMobtalk({
  enabled = process.env.MOBTALK_EXTRA !== '0' && process.env.CLIENT_PATCHES !== '0',
  root = ROOT,
  cdn = path.join(root, 'client/cdn-mct.tepaylink.vn/h5'),
  keyFile = path.join(root, 'server/config/resources.json'),
  extraFile = process.env.MOBTALK_FILE || path.join(root, 'server/data/mobtalk-extra.json'),
  cfgIds = null,
  warn = console.warn,
} = {}) {
  const served = new Map(); // CDN-relative path -> { data, etag }
  let table = new Map(), mode = 'none', merged = null, original = null, files = {};
  try {
    const key = resenc.loadKey(keyFile);
    files = { mobtalk: BUILD_DIR + resenc.fileName(key, 'mobtalk.json'), mobs: BUILD_DIR + resenc.fileName(key, 'mobs.json') };
    const read = (rel) => {
      const { rounds, plain } = resenc.decrypt(key, fs.readFileSync(path.join(cdn, rel)));
      return { rounds, json: JSON.parse(plain.toString('utf8')) };
    };
    const mobtalk = read(files.mobtalk), mobs = read(files.mobs);
    if (!mobtalk.json || typeof mobtalk.json !== 'object' || Array.isArray(mobtalk.json)) throw Error('data/mobtalk.json không phải object');
    if (!Array.isArray(mobs.json.says) || !mobs.json.talks || typeof mobs.json.talks !== 'object') throw Error('data/mobs.json thiếu says/talks');
    original = clientTable(mobs.json, mobtalk.json);
    table = original; mode = 'original';
    if (enabled) {
      const extra = loadExtra(extraFile);
      const lines = new Map([...original].map(([id, list]) => [id, unique(list)]));
      merged = buildMerged(lines, cfgIds || spawnableCfgIds(root), extra);
      const tables = [
        [files.mobtalk, Buffer.from(JSON.stringify(merged)), mobtalk.rounds],
        [files.mobs, Buffer.from(JSON.stringify({ ...mobs.json, talks: {} })), mobs.rounds],
      ];
      const out = new Map();
      for (const [rel, plain, rounds] of tables) {
        const data = resenc.encrypt(key, plain, { rounds });
        if (!resenc.decrypt(key, data).plain.equals(plain)) throw Error('mã hoá lại không khớp');
        out.set(rel, { data, etag: '"vlcm-mobtalk-' + crypto.createHash('sha1').update(data).digest('hex').slice(0, 20) + '"' });
      }
      for (const [rel, v] of out) served.set(rel, v);
      table = new Map(Object.entries(merged).map(([id, list]) => [Number(id), list]));
      mode = 'merged';
    }
  } catch (error) {
    served.clear(); merged = null;
    warn(`[mobtalk] không dựng được bảng lời quái (${error.message}) — phục vụ data/mobtalk.json và data/mobs.json gốc.`);
  }
  return {
    mode, table, merged, original, files,
    // `rel` is the path under the CDN root with forward slashes.
    serve: (rel) => served.get(rel) || null,
  };
}

module.exports = { createMobtalk, weigh, loadExtra, clientTable, spawnableCfgIds, buildMerged, MAX_LINES, TOLERANCE };
