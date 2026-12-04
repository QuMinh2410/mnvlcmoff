// Đổi phái (change sect), newer build 29ee050459b0 (C 3021/3023/3025, S 3020/3022/3024/3026).
// Pure test: the factory is called directly with a stub send. The S bodies are parsed exactly as the
// client reads them (chunk-G3EORUUW.js readers A/M).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, validate } = require('../src/network/codec.cjs');
const makeDoiPhai = require('../src/gameplay/doi-phai.cjs');
const rules = require('../data/party-change.json');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  let saves = 0, changes = 0;
  const dp = makeDoiPhai({ send, save: () => { saves++; }, onChange: () => { changes++; } });
  const ws = { ready: true, role: { id: 7, party: 1, known: {}, inventory: { slots: [] } } };
  return { dp, ws, sent, saves: () => saves, changes: () => changes };
}
function give(ws, id, count) { ws.role.inventory.slots.push({ slot: 100 + ws.role.inventory.slots.length, id, count }); }

// S 3020 PartyChangeOpen: u8 current, u8 count, count*(u8 party, u8 open)
function parseOpen(b) {
  let o = 0; const current = b[o++]; const n = b[o++]; const list = [];
  for (let i = 0; i < n; i++) list.push({ party: b[o++], open: b[o++] === 1 });
  assert.equal(o, b.length);
  return { current, list };
}
// S 3022 PartyChangeResult: u8 ok, u8 party
function parseResult(b) { assert.equal(b.length, 2); return { ok: b[0] === 1, party: b[1] }; }
// S 3024 PartyEquipInfo: i16 slot, i32 id, u8 party, i32 next, i32 material, i32 count, u32 copper, u16 rate
function parseEquipInfo(b) {
  let o = 0; const slot = b.readInt16BE(o); o += 2; const id = b.readInt32BE(o); o += 4; const party = b[o++];
  const next = b.readInt32BE(o); o += 4; const material = b.readInt32BE(o); o += 4; const count = b.readInt32BE(o); o += 4;
  const copper = b.readUInt32BE(o); o += 4; const rate = b.readUInt16BE(o); o += 2;
  assert.equal(o, b.length);
  return { slot, id, party, next, material, count, copper, rate };
}

test('codec enforces the decoded C body sizes', () => {
  assert.throws(() => validate(0xbcd, Buffer.alloc(0)), /length/);
  assert.doesNotThrow(() => validate(0xbcd, Buffer.alloc(1)));
  assert.throws(() => validate(0xbcf, Buffer.alloc(6)), /length/);
  assert.doesNotThrow(() => validate(0xbcf, Buffer.alloc(7)));
  assert.doesNotThrow(() => validate(0xbd1, Buffer.alloc(7)));
});

test('login is dormant (the sect menu only appears on NPC interaction)', () => {
  const s = setup();
  s.dp.login(s.ws);
  assert.equal(s.sent.length, 0);
});

test('open() pushes the full party menu with the LOCAL open flags', () => {
  const s = setup();
  s.dp.open(s.ws);
  const m = parseOpen(s.sent.at(-1).body);
  assert.equal(m.current, 1);
  assert.equal(m.list.length, rules.parties.length);
  assert.equal(m.list[0].open, true);  // Thiếu Lâm open
  assert.equal(m.list[4].open, false); // Bạch Đà closed locally
});

test('changing sect spends a token, converts skills by slot and replies ok', () => {
  const s = setup();
  // Learn party-1 skills, then convert to party 2 and check they remap to party-2 skills.
  s.ws.role.known = { 51011: { level: 3, slot: 1 }, 51013: { level: 1, slot: 2 }, 50000: { level: 1, slot: 0 } };
  give(s.ws, rules.token, 1);
  const b = Buffer.from([2]);
  assert.equal(s.dp.handle(s.ws, 0xbcd, b), true);
  const r = parseResult(s.sent.at(-1).body);
  assert.equal(r.ok, true); assert.equal(r.party, 2);
  assert.equal(s.ws.role.party, 2);
  assert.equal(s.ws.role.inventory.slots.length, 0, 'token consumed');
  assert.ok(!s.ws.role.known[51011], 'old party-1 skill removed');
  assert.equal(s.ws.role.known[50000].level, 1, 'shared (party 0) skill untouched');
  // party-2 skill in the needLevel-1/mode-1 slot gained the converted level.
  const skills = require('../data/skills.json');
  const p2 = skills.filter(x => x.party === 2).sort((a, c) => a.needLevel - c.needLevel || a.mode - c.mode);
  assert.equal(s.ws.role.known[p2[0].id].level, 3, 'level carried over, slot preserved');
  assert.ok(s.changes() >= 1);
});

test('a change without the token, to the same sect, or to a closed sect is refused (ok=0)', () => {
  const s = setup();
  // no token
  s.dp.handle(s.ws, 0xbcd, Buffer.from([2]));
  assert.equal(parseResult(s.sent.at(-1).body).ok, false);
  assert.equal(s.ws.role.party, 1);
  // same sect
  give(s.ws, rules.token, 1);
  s.dp.handle(s.ws, 0xbcd, Buffer.from([1]));
  assert.equal(parseResult(s.sent.at(-1).body).ok, false);
  // closed sect (party 5)
  s.dp.handle(s.ws, 0xbcd, Buffer.from([5]));
  assert.equal(parseResult(s.sent.at(-1).body).ok, false);
});

test('equip-info quote round-trips the wire with next=0 (documented safe no-op)', () => {
  const s = setup();
  const b = Buffer.alloc(7); b.writeInt16BE(3, 0); b.writeInt32BE(123456, 2); b[6] = 2;
  assert.equal(s.dp.handle(s.ws, 0xbcf, b), true);
  const q = parseEquipInfo(s.sent.at(-1).body);
  assert.equal(q.slot, 3); assert.equal(q.id, 123456); assert.equal(q.party, 2);
  assert.equal(q.next, 0, 'no cross-party equipment table on the server -> no conversion offered');
  assert.equal(q.material, rules.equip.material);
});

test('handle leaves foreign packets alone', () => {
  const s = setup();
  assert.equal(s.dp.handle(s.ws, 0x6e, Buffer.alloc(4)), false);
});
