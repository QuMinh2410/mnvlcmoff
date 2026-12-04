// Bàn Quay May Mắn (lucky spin wheel), newer build 29ee050459b0 (C 3180/3182/3184, S 3181/3183/3185).
// Pure test: S bodies parsed exactly as the client readers Q/$/z (chunk-VHO53SYQ.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, validate } = require('../src/network/codec.cjs');
const makeYuanpan = require('../src/gameplay/yuanpan.cjs');
const rules = require('../data/yuanpan.json');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  const granted = [];
  const grant = (r, id, n) => { granted.push({ id, n }); return true; };
  const yp = makeYuanpan({ send, save: () => {}, grant });
  const ws = { ready: true, role: { id: 4, inventory: { slots: [] } } };
  return { yp, ws, sent, granted, last: (id) => sent.filter(p => p.id === id).at(-1) };
}
function give(ws, id, count) { ws.role.inventory.slots.push({ slot: 100 + ws.role.inventory.slots.length, id, count }); }
// S 3181 Info (reader Q)
function parseInfo(b) {
  let o = 0; b.readInt32BE(o); o += 4; const waiting = b[o++] === 1; const wo = b.readInt32BE(o); o += 4;
  const ma = b.readInt32BE(o); o += 4; const n = b[o++]; const mon = [];
  for (let i = 0; i < n; i++) { const itemId = b.readInt32BE(o); o += 4; mon.push({ itemId, own: b[o++] === 1 }); }
  const tinhId = b.readInt32BE(o); o += 4; const tinhN = b.readInt32BE(o); o += 4;
  const maTId = b.readInt32BE(o); o += 4; const maTN = b.readInt32BE(o); o += 4;
  const maPer = b[o++]; const tinhPer = o < b.length ? b[o++] : 1;
  assert.equal(o, b.length, 'S 3181 fully consumed');
  return { waiting, o: wo, ma, mon, tinhId, tinhN, maTId, maTN, maPer, tinhPer };
}
// S 3183 Spin ($): u8 ok, u8 kind, i32 o, i32 ma
function parseSpin(b) { assert.equal(b.length, 10); return { ok: b[0] === 1, kind: b[1], o: b.readInt32BE(2), ma: b.readInt32BE(6) }; }
// S 3185 Claim (z): u8 ok, i32 ma
function parseClaim(b) { assert.equal(b.length, 5); return { ok: b[0] === 1, ma: b.readInt32BE(1) }; }

test('codec enforces the decoded C body sizes (incl. Open2 74275)', () => {
  assert.doesNotThrow(() => validate(0xc6c, Buffer.alloc(4)));
  assert.throws(() => validate(0xc6c, Buffer.alloc(1)), /length/);
  assert.doesNotThrow(() => validate(0xc6e, Buffer.alloc(1)));
  assert.doesNotThrow(() => validate(0xc70, Buffer.alloc(0)));
  assert.doesNotThrow(() => validate(0x12223, Buffer.alloc(5)));
  assert.throws(() => validate(0x12223, Buffer.alloc(4)), /length/);
});

test('login is dormant for a fresh role', () => {
  const s = setup();
  s.yp.login(s.ws);
  assert.equal(s.sent.length, 0);
});

test('Open round-trips the full prize wheel and the costs', () => {
  const s = setup();
  give(s.ws, rules.materials.tinhThach, 5);
  const b = Buffer.alloc(4); b.writeInt32BE(-1, 0);
  s.yp.handle(s.ws, 0xc6c, b);
  const info = parseInfo(s.last(0xc6d).body);
  assert.equal(info.mon.length, rules.wheel.length);
  assert.equal(info.mon[0].itemId, rules.wheel[0].itemId);
  assert.equal(info.tinhId, rules.materials.tinhThach);
  assert.equal(info.tinhN, 5);
  assert.equal(info.tinhPer, rules.spinCostTinh);
  assert.equal(info.waiting, false);
});

test('spin lands on a valid slot after spending Tinh Thạch; claim grants that prize', () => {
  const s = setup();
  give(s.ws, rules.materials.tinhThach, 5);
  s.yp.handle(s.ws, 0xc6e, Buffer.from([0])); // Spin mode 0
  const sp = parseSpin(s.last(0xc6f).body);
  assert.equal(sp.ok, true); assert.equal(sp.kind, 0);
  assert.ok(sp.o >= 0 && sp.o < rules.wheel.length);
  assert.equal(s.ws.role.yuanpan.waiting, true);
  // one Tinh Thạch spent
  const left = s.ws.role.inventory.slots.filter(it => it.id === rules.materials.tinhThach).reduce((a, it) => a + it.count, 0);
  assert.equal(left, 4);
  s.yp.handle(s.ws, 0xc70, Buffer.alloc(0)); // Claim
  const cl = parseClaim(s.last(0xc71).body);
  assert.equal(cl.ok, true);
  assert.equal(s.granted.at(-1).id, rules.wheel[sp.o].itemId);
  assert.equal(s.ws.role.yuanpan.waiting, false);
});

test('spin without Tinh Thạch is refused (ok=0)', () => {
  const s = setup();
  s.yp.handle(s.ws, 0xc6e, Buffer.from([0]));
  assert.equal(parseSpin(s.last(0xc6f).body).ok, false);
});

test('Open2 (74275 generic channel) is consumed but stays dormant (no reply)', () => {
  const s = setup();
  const b = Buffer.alloc(5); b.writeInt32BE(-1, 0); b[4] = 1;
  assert.equal(s.yp.handle(s.ws, 0x12223, b), true);
  assert.equal(s.sent.length, 0, 'no State/Cfg emitted for the shared beast channel');
});

test('login pushes once a prize has been won; persistence round-trips', () => {
  const s = setup();
  s.ws.role.yuanpan = { waiting: false, o: -1, owned: { [rules.wheel[0].itemId]: true } };
  s.yp.login(s.ws);
  assert.ok(s.sent.some(p => p.id === 0xc6d));
  const copy = JSON.parse(JSON.stringify(s.ws.role));
  assert.equal(makeYuanpan({ send: () => {} }).init(copy).owned[rules.wheel[0].itemId], true);
});
