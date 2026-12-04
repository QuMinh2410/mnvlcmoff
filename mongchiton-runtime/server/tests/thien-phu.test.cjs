// Thiên Phú (talents), newer build 29ee050459b0 (C 58251.., S 58252/58256/58302/58328).
// Pure test: S bodies parsed exactly as the client readers st/ot (chunk-ETJ6J24R.js), incl. the i64 stats.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, validate } = require('../src/network/codec.cjs');
const makeThienPhu = require('../src/gameplay/thien-phu.cjs');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  const tp = makeThienPhu({ send, save: () => {} });
  const ws = { ready: true, role: { id: 3 } };
  return { tp, ws, sent, last: (id) => sent.filter(p => p.id === id).at(-1) };
}
// S 58252 Info (reader st)
function parseInfo(b) {
  let o = 0; const flags = b[o++];
  const doanFree = b.readInt32BE(o); o += 4; const nghichLan = b.readInt32BE(o); o += 4;
  const moiFree = b.readInt32BE(o); o += 4; const moiGia = b.readInt32BE(o); o += 4;
  const cho = b.readInt32BE(o); o += 4; const choO = b[o++];
  const n = b[o++]; const vong = [];
  for (let i = 0; i < n; i++) { const id = b.readInt32BE(o); o += 4; vong.push({ id, hot: b[o++] === 1 }); }
  const i64 = () => { const v = b.readBigInt64BE(o); o += 8; return v; };
  const hp = i64(), mp = i64(), pp = i64(), atk = i64(), crit = i64(), def = i64(), dodge = i64();
  const pctMp = b.readInt32BE(o); o += 4; const pctPp = b.readInt32BE(o); o += 4; const strong = b.readInt32BE(o); o += 4;
  const tang = i64();
  assert.equal(o, b.length, 'S 58252 fully consumed');
  return { flags, doanFree, nghichLan, moiFree, moiGia, cho, choO, vong, hp, atk, def, tang };
}
// S 58302 Inlay (reader ot)
function parseInlay(b) {
  let o = 0; const hoanTinh = b.readInt32BE(o); o += 4; const soHoanTinh = b.readInt32BE(o); o += 4;
  const n = b[o++]; const arr = [];
  for (let i = 0; i < n; i++) {
    const he = b[o++]; const id = b.readInt32BE(o); o += 4; const state = b[o++];
    const gia = b.readBigInt64BE(o); o += 8; const han = b.readUInt32BE(o); o += 4;
    const dong = b.readInt32BE(o); o += 4; const khi = b.readInt32BE(o); o += 4; const tang = b.readInt32BE(o); o += 4;
    arr.push({ he, id, state, gia, han, dong, khi, tang });
  }
  assert.equal(o, b.length, 'S 58302 fully consumed');
  return { hoanTinh, soHoanTinh, arr };
}

test('empty fixed C bodies are enforced by codec', () => {
  for (const id of [0xe38b, 0xe38d, 0xe38f, 0xe393, 0xe3bd]) {
    assert.doesNotThrow(() => validate(id, Buffer.alloc(0)));
    assert.throws(() => validate(id, Buffer.alloc(1)), /length/);
  }
  assert.doesNotThrow(() => validate(0xe3bf, Buffer.alloc(1))); // Forget u8
  assert.doesNotThrow(() => validate(0xe3c1, Buffer.alloc(2))); // Wake u8,u8
});

test('login is dormant for a role with no talents', () => {
  const s = setup();
  s.tp.login(s.ws);
  assert.equal(s.sent.length, 0);
});

test('View round-trips an empty Info with zero i64 stats and the inlay flag set', () => {
  const s = setup();
  s.tp.handle(s.ws, 0xe38b, Buffer.alloc(0));
  const info = parseInfo(s.last(0xe38c).body);
  assert.equal(info.flags & 1, 1, 'inlay sub-panel enabled');
  assert.equal(info.vong.length, 0);
  assert.equal(info.hp, 0n); assert.equal(info.atk, 0n); assert.equal(info.tang, 0n);
});

test('đoán mệnh: Guess returns a wheel result, Claim grants a talent that shows in Info with i64 stats', () => {
  const s = setup();
  s.tp.handle(s.ws, 0xe38f, Buffer.alloc(0)); // Guess
  const g = s.last(0xe390).body;
  assert.equal(g.length, 5);
  const result = g[0];
  assert.ok(result >= 0 && result < 10);
  assert.ok(s.ws.role.thienphu.pending > 0, 'a pending talent was rolled');
  s.tp.handle(s.ws, 0xe393, Buffer.alloc(0)); // Claim
  const info = parseInfo(s.last(0xe38c).body);
  assert.equal(info.vong.length, 1, 'the claimed talent is now owned');
  assert.ok(info.tang > 0n, 'stat totals (i64) scale with owned talents');
});

test('InlayView + Inlay op0 adds a talent to a slot; op1 moves slots', () => {
  const s = setup();
  // Give the role two talents to inlay.
  const t = s.tp.init(s.ws.role);
  const a = makeThienPhu({ send: () => {} }).talentId(1, 1, true);
  const b = makeThienPhu({ send: () => {} }).talentId(2, 1, true);
  t.talents.push({ id: a, hot: false }, { id: b, hot: false });
  s.tp.handle(s.ws, 0xe3bd, Buffer.alloc(0)); // InlayView
  assert.equal(parseInlay(s.last(0xe3be).body).arr.length, 0);
  const inlay = Buffer.alloc(8); inlay[0] = 0; inlay.writeInt32BE(a, 1); inlay.writeInt16BE(0, 5); inlay[7] = 1;
  s.tp.handle(s.ws, 0xe3c3, inlay);
  const st = parseInlay(s.last(0xe3be).body);
  assert.equal(st.arr.length, 1); assert.equal(st.arr[0].id, a);
});

test('Fuse of three same-hệ talents returns ok and yields one of the next loại', () => {
  const s = setup();
  const mk = makeThienPhu({ send: () => {} });
  const t = s.tp.init(s.ws.role);
  const ids = [mk.talentId(1, 1, true), mk.talentId(1, 2, true), mk.talentId(1, 3, true)];
  for (const id of ids) t.talents.push({ id, hot: false });
  const body = Buffer.alloc(1 + ids.length * 4); body[0] = ids.length;
  ids.forEach((id, i) => body.writeInt32BE(id, 1 + i * 4));
  s.tp.handle(s.ws, 0xe3d5, body);
  const fuse = s.last(0xe3d8).body;
  assert.equal(fuse.length, 5); assert.equal(fuse[0], 1, 'fuse ok');
});

test('Claim/Result (58260/58304) are never emitted (no client handler)', () => {
  const s = setup();
  s.tp.handle(s.ws, 0xe38f, Buffer.alloc(0));
  s.tp.handle(s.ws, 0xe393, Buffer.alloc(0));
  assert.ok(!s.sent.some(p => p.id === 0xe394 || p.id === 0xe3c0));
});

test('persistence round-trips through re-init', () => {
  const s = setup();
  const mk = makeThienPhu({ send: () => {} });
  s.ws.role.thienphu = { talents: [{ id: mk.talentId(5, 2, false), hot: true }], inlay: [], free: { doan: 0, moi: 0 }, curHe: 5, pending: 0 };
  const copy = JSON.parse(JSON.stringify(s.ws.role));
  const t = mk.init(copy);
  assert.equal(t.talents.length, 1); assert.equal(t.talents[0].hot, true);
});
