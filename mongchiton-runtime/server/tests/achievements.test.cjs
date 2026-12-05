const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');

const codec = require('../src/network/codec.cjs');
const factory = require('../src/gameplay/achievements.cjs');

// A reader that mirrors the client's binary reads (big-endian), so the pure tests parse the exact
// bytes the client's xt()/Ct() decoders would (see chunk-OZKQYQFC.js, docs/PROTOCOL-THANH-TUU.md).
function reader(buf) {
  let o = 0;
  return {
    u8: () => buf.readUInt8(o++), u16: () => { const v = buf.readUInt16BE(o); o += 2; return v; },
    u32: () => { const v = buf.readUInt32BE(o); o += 4; return v; },
    i32: () => { const v = buf.readInt32BE(o); o += 4; return v; },
    f64: () => { const v = buf.readDoubleBE(o); o += 8; return v; },
    str: () => { const n = buf.readUInt16BE(o); o += 2; const s = buf.toString('utf8', o, o + n); o += n; return s; },
    done: () => o === buf.length, left: () => buf.length - o,
  };
}

// A fixed fixture catalog, injected so the pure tests do not depend on which catalog ships. It uses the
// catalog's REAL childKind codes (see docs/PROTOCOL-THANH-TUU.md) and spans all five kinds (0–4). The
// role in fullRole() completes exactly the ids asserted below.
const FIXTURE = [
  { id: 1,  kind: 0, childKind: 2,  count: 10,     point: 2,  name: 'Đăng nhập 10 ngày' },            // login days ✓
  { id: 2,  kind: 0, childKind: 3,  count: 999,    point: 5,  name: 'Online 999 giờ' },               // online hours ✗
  { id: 10, kind: 1, childKind: 63, count: 1,      point: 10, goodId: 2016, goodNum: 2,
    title: 'Thần Tiên Quyến Lữ', name: 'Kết hôn' },                                                    // married ✓ (reward)
  { id: 11, kind: 1, childKind: 10, count: 1,      point: 3,  name: 'Lập bang' },                      // guild ✗
  { id: 12, kind: 1, childKind: 27, count: 100000, point: 5,  goodId: 7004, name: 'Phú hào' },         // wealth ✓ (item)
  { id: 20, kind: 2, childKind: 30, count: 30,     point: 10, name: 'Cấp 30' },                        // level ✓
  { id: 21, kind: 2, childKind: 30, count: 60,     point: 10, name: 'Cấp 60' },                        // level ✓
  { id: 22, kind: 2, childKind: 32, count: 1,      point: 5,  name: 'Thông 1 mạch' },                  // meridian ✗
  { id: 23, kind: 1, childKind: 28, count: 100,    point: 5,  name: '100 nhiệm vụ' },                  // quests ✗
  { id: 24, kind: 2, childKind: 30, count: 40,     point: 5,  name: 'Cấp 40' },                        // level ✓ (not at 30)
  { id: 30, kind: 3, childKind: 34, count: 1,      point: 5,  name: 'Trang bị 1 sao' },                // stars ✓
  { id: 31, kind: 1, childKind: 27, count: 1,      point: 2,  name: 'Có tiền' },                       // wealth ✓
  { id: 32, kind: 3, childKind: 33, count: 6,      point: 5,  name: 'Vũ khí 6 sao' },                  // stars ✓
  { id: 40, kind: 4, childKind: 56, count: 10,     point: 5,  name: 'PK tử vong 10' },                 // inert ✗
  { id: 41, kind: 4, childKind: 61, count: 500,    point: 10, name: 'Ám khí 500' },                    // inert ✗
];

// Build a module instance over a stub `send`/`grant`, capturing outgoing packets. Uses the FIXTURE
// catalog unless the caller overrides it.
function make(overrides = {}) {
  const sent = [];
  const send = (ws, id, fn) => { const w = new codec.Writer(); fn(w); sent.push({ ws, id, body: w.bytes() }); };
  const notices = [];
  const grants = [];
  const roster = overrides.roster || [];
  const ach = factory({
    send,
    roles: () => roster,
    clients: new Set(),
    save: () => {},
    grant: overrides.grant || ((r, id, n) => { grants.push({ id, n }); return true; }),
    notice: (ws, t) => notices.push(t),
    catalog: overrides.catalog || FIXTURE,
  });
  return { ach, sent, notices, grants, roster };
}

const fullRole = () => ({
  id: 1, name: 'Hiệp Khách', level: 65, party: 1, copper: 500000,
  welfare: { online: { loginTotal: 12 } },
  wedding: { spouse: 2 },
  inventory: { slots: [{ id: 100, slot: 0, stars: [6, 2] }] },
});

// ---------------------------------------------------------------------------------------------------
test('catalog loads and the 580 Catalog packet round-trips at the client xt() layout', () => {
  const { ach } = make();
  assert.ok(ach.catalog.length >= 10, 'a catalog is loaded');
  const kinds = new Set(ach.catalog.map(r => r.kind));
  for (const k of [0, 1, 2, 3, 4]) assert.ok(kinds.has(k), `kind ${k} present`);

  const { ach: a2, sent } = make();
  const ws = { role: fullRole(), ready: true };
  a2.handle(ws, 570, Buffer.alloc(4)); // stale (zero) hash -> full catalog
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, 580);

  const r = reader(sent[0].body);
  assert.equal(r.u32(), a2.hash);
  const flags = r.u8();
  assert.equal(flags & 1, 0, 'not "same"');
  assert.equal(flags & 2, 2, '"last" set');
  const nAch = r.u16();
  assert.equal(nAch, a2.catalog.length);
  for (let i = 0; i < nAch; i++) {
    const row = { id: r.i32(), kind: r.u8(), count: r.i32(), point: r.i32(), ico: r.i32(), goodId: r.i32(),
      name: r.str(), title: r.str(), desc: r.str(), note: r.str(), goodName: r.str() };
    const src = a2.catalog.find(x => x.id === row.id);
    assert.ok(src, `row ${row.id} is from the catalog`);
    assert.equal(row.name, src.name);
    assert.equal(row.count, src.count);
  }
  const nTitle = r.u16();
  assert.ok(nTitle >= 1, 'title rows ride along in the same catalog');
  for (let i = 0; i < nTitle; i++) { r.i32(); r.str(); for (let j = 0; j < 7; j++) r.i32(); }
  assert.ok(r.done(), 'the 580 body is fully consumed by the client layout');
});

test('a cached hash is answered with flags=same and an empty body (5 bytes)', () => {
  const { ach, sent } = make();
  const ws = { role: fullRole(), ready: true };
  const b = Buffer.alloc(4); b.writeUInt32BE(ach.hash);
  ach.handle(ws, 570, b);
  assert.equal(sent[0].body.length, 5);
  const r = reader(sent[0].body);
  assert.equal(r.u32(), ach.hash);
  assert.equal(r.u8() & 1, 1, 'same bit set');
});

test('achievements in several kinds unlock from role state and points accumulate', () => {
  const { ach, notices } = make();
  const ws = { role: fullRole(), ready: true };
  ach.login(ws); // silent catch-up folds in everything already satisfied
  const s = ws.role.achievements;
  // kind 0 (login days, id 1), kind 1 (marriage id 10, wealth id 12),
  // kind 2 (level id 20/21, dugu id 24), kind 3 (mount grade 30, count 31, stars 32).
  for (const id of [1, 10, 12, 20, 21, 24, 30, 31, 32]) assert.ok(s.completed.includes(id), `achievement ${id} completed`);
  // Not satisfied: online-hours (2), guild (11), realm (22), meridian (23), and the inert PvP/war (40,41).
  for (const id of [2, 11, 22, 23, 40, 41]) assert.ok(!s.completed.includes(id), `achievement ${id} not completed`);
  const expected = ach.catalog.filter(r => s.completed.includes(r.id)).reduce((a, r) => a + r.point, 0);
  assert.equal(s.points, expected);
  assert.ok(s.points > 0);
  assert.equal(notices.length, 0, 'the silent login catch-up does not toast');
});

test('inert PvP/war rows never complete even with extreme counters', () => {
  const { ach } = make();
  const ws = { role: { ...fullRole(), achievements: { onlineSeconds: 99999999 } }, ready: true };
  ach.login(ws);
  assert.ok(!ws.role.achievements.completed.includes(40));
  assert.ok(!ws.role.achievements.completed.includes(41));
});

test('a newly completed achievement pushes S582 once (non-silent tick)', () => {
  const { ach, sent, notices } = make();
  const ws = { role: { id: 5, name: 'X', level: 1, copper: 0, mounts: { list: [] }, inventory: { slots: [] },
    welfare: { online: { loginTotal: 1 } } }, ready: true };
  ach.login(ws); // nothing completes yet
  assert.equal(sent.filter(p => p.id === 582).length, 0);
  ws.role.level = 30; // now id 20 (level 30) qualifies
  ach.evaluate(ws);
  const dones = sent.filter(p => p.id === 582);
  assert.equal(dones.length, 1, 'exactly one Done push');
  const r = reader(dones[0].body);
  assert.equal(r.i32(), 20);
  r.u8(); // flags
  assert.equal(r.i32(), ws.role.achievements.points);
  assert.ok(notices.some(t => t.includes('thành tựu mới')));
  // Re-evaluating does not push again.
  sent.length = 0;
  ach.evaluate(ws);
  assert.equal(sent.filter(p => p.id === 582).length, 0);
});

test('reward (title + item) is granted exactly once on claim, refused on second claim', () => {
  const grants = [];
  const { ach, sent, notices } = make({ grant: (r, id, n) => { grants.push({ id, n }); return true; } });
  const ws = { role: fullRole(), ready: true };
  ach.login(ws);
  // id 10 "Kết Tóc Se Duyên": reward goodId 2016 x2 + title "Thần Tiên Quyến Lữ".
  const row = ach.catalog.find(r => r.id === 10);
  assert.ok(ws.role.achievements.completed.includes(10));
  assert.ok(ws.role.achievements.titles.includes(row.title), 'reward title recorded on completion');

  ach.handle(ws, 573, i32(10));
  assert.deepEqual(grants, [{ id: 2016, n: 2 }], 'item granted once with its quantity');
  assert.ok(ws.role.achievements.claimed.includes(10));
  let claim = sent.filter(p => p.id === 583).pop();
  assert.equal(claimOk(claim.body), 1, 'first claim ok=1');

  sent.length = 0; grants.length = 0;
  ach.handle(ws, 573, i32(10));
  assert.equal(grants.length, 0, 'second claim grants nothing');
  claim = sent.filter(p => p.id === 583).pop();
  assert.equal(claimOk(claim.body), 0, 'second claim refused (ok=0)');
  assert.ok(notices.some(t => t.includes('đã được nhận')));
});

test('claiming an unfinished achievement is refused', () => {
  const { ach, sent, grants } = make();
  const ws = { role: { id: 9, name: 'Y', level: 1, copper: 0, mounts: { list: [] }, inventory: { slots: [] },
    welfare: { online: { loginTotal: 1 } } }, ready: true };
  ach.login(ws);
  ach.handle(ws, 573, i32(20)); // level 30, not reached
  assert.equal(grants.length, 0);
  assert.equal(claimOk(sent.find(p => p.id === 583).body), 0);
});

test('the 581 Info packet round-trips at the client Ct() layout', () => {
  const { ach, sent } = make();
  const ws = { role: fullRole(), ready: true };
  ach.handle(ws, 571, Buffer.alloc(0));
  const info = sent.find(p => p.id === 581);
  const r = reader(info.body);
  const points = r.i32(), max = r.i32(), titleCount = r.i32(), owed = r.f64();
  assert.equal(points, ws.role.achievements.points);
  assert.equal(max, ach.maxPoints);
  assert.equal(owed, 0);
  assert.ok(titleCount >= 1);
  const d = r.u16();
  const done = new Map();
  for (let i = 0; i < d; i++) done.set(r.i32(), r.u8());
  const p = r.u16();
  for (let i = 0; i < p; i++) { r.i32(); r.f64(); }
  assert.ok(r.done(), 'the 581 body is fully consumed');
  assert.equal(d + p, ach.catalog.length, 'every catalog row is either done or in-progress');
  // A completed row with an item reward is still pending (claimable) before it is claimed.
  assert.equal(done.get(12) & 1, 1, 'wealth reward (item) pending');
});

test('the 574 Search / 575 Compare social packets read the roster', () => {
  const other = { id: 2, name: 'Đối Thủ', level: 40, party: 2, achievements: { points: 0, completed: [], claimed: [] } };
  const { ach, sent } = make({ roster: [fullRole(), other] });
  const ws = { role: fullRole(), ready: true };

  const name = Buffer.from('Đối', 'utf8');
  const sb = Buffer.alloc(4 + name.length); sb.writeUInt16BE(0, 0); sb.writeUInt16BE(name.length, 2); name.copy(sb, 4);
  ach.handle(ws, 574, sb);
  const sr = reader(sent.find(p => p.id === 584).body);
  sr.u16(); const n = sr.u8();
  assert.ok(n >= 1);
  let found = false;
  for (let i = 0; i < n; i++) { const id = sr.i32(); sr.str(); sr.u16(); sr.u8(); if (id === 2) found = true; }
  assert.ok(found, 'search found the other player');

  sent.length = 0;
  ach.handle(ws, 575, i32(2));
  const cr = reader(sent.find(p => p.id === 585).body);
  assert.equal(cr.i32(), 2);
  assert.equal(cr.str(), 'Đối Thủ');
  cr.i32(); // points
  const cd = cr.u16(); for (let i = 0; i < cd; i++) cr.i32();
  const cp = cr.u16(); for (let i = 0; i < cp; i++) { cr.i32(); cr.f64(); }
  assert.ok(cr.done());
});

test('codec validate() enforces the new fixed achievement packet sizes', () => {
  assert.doesNotThrow(() => codec.validate(573, Buffer.alloc(4)));
  assert.doesNotThrow(() => codec.validate(575, Buffer.alloc(4)));
  assert.throws(() => codec.validate(573, Buffer.alloc(3)), /length/);
  assert.throws(() => codec.validate(575, Buffer.alloc(5)), /length/);
});

function i32(v) { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; }
function claimOk(body) { return body.readUInt8(4); } // 583 = i32 id + u8 ok

// ---------------------------------------------------------------------------------------------------
// Black-box: the panel's request/response wire path over a real server. win32 cannot catch SIGTERM for
// the graceful-teardown this harness uses, so skip the spawn there (CLAUDE.md).
const frame = (id, body) => { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; };
const delay = ms => new Promise(r => setTimeout(r, ms));
async function until(fn) { for (let i = 0; i < 200; i++) { if (fn()) return; await delay(10); } throw Error('timeout'); }

test('black-box: open/info/claim/compare wire path', { timeout: 20000, skip: process.platform === 'win32' && 'needs POSIX SIGTERM' }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mct-ach-'));
  const port = 32207, state = path.join(dir, 'state.json');
  let child; const sockets = [];
  const start = async () => { child = spawn(process.execPath, ['server/index.cjs'],
    { env: { ...process.env, OPEN_LOGIN: '1', MYSQL_URL: '', REDIS_URL: '', PORT: String(port), STATE_FILE: state, SAVE_INTERVAL_MS: '60000', CDN_MISS_LOG: path.join(dir, 'miss.log') }, stdio: ['ignore', 'pipe', 'pipe'] });
    await once(child.stdout, 'data'); };
  const api = async (route, body) => (await fetch(`http://127.0.0.1:${port}/api/${route}`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    await start();
    const { token } = await api('login', { account: 'z' });
    const { role } = await api('role/create', { token, name: 'z', party: 1, head: 10 });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws); await once(ws, 'open');
    const messages = []; ws.on('message', b => messages.push(b));
    const hello = Buffer.alloc(8 + Buffer.byteLength(token));
    hello.writeUInt16BE(3); hello.writeUInt16BE(Buffer.byteLength(token), 2); hello.write(token, 4);
    hello.writeInt32BE(role.id, 4 + Buffer.byteLength(token)); ws.send(frame(1, hello));
    await until(() => messages.some(b => b.readInt32BE(2) === 102));
    const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
    await until(() => messages.some(b => b.readInt32BE(2) === 103));

    // Open the panel (Catalog, stale hash 0) -> S580; request Info -> S581.
    messages.length = 0;
    ws.send(frame(570, Buffer.alloc(4)));
    await until(() => messages.some(b => b.readInt32BE(2) === 580));
    const cat = messages.find(b => b.readInt32BE(2) === 580).subarray(6);
    const cr = reader(cat); cr.u32(); cr.u8(); assert.ok(cr.u16() >= 10, 'catalog carries achievement rows');

    ws.send(frame(571, Buffer.alloc(0)));
    await until(() => messages.some(b => b.readInt32BE(2) === 581));

    // Claim an achievement a fresh role has not completed -> S583 ok=0 (and the socket stays open).
    ws.send(frame(573, i32(20)));
    await until(() => messages.some(b => b.readInt32BE(2) === 583));
    assert.equal(messages.find(b => b.readInt32BE(2) === 583).subarray(6).readUInt8(4), 0);

    // Compare with self -> S585.
    ws.send(frame(575, i32(role.id)));
    await until(() => messages.some(b => b.readInt32BE(2) === 585));

    assert.equal(ws.readyState, WebSocket.OPEN, 'no size mismatch closed the socket');
  } finally {
    for (const s of sockets) s.terminate();
    if (child && child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
