// Hồn Hoàn (soul-ring), newer build 29ee050459b0 (C 3160/3162-3166, S 3161).
// Pure test: S 3161 is parsed exactly as the client reader `nt` (chunk-V25OWYHH.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, validate } = require('../src/network/codec.cjs');
const makeHonHoan = require('../src/gameplay/hon-hoan.cjs');
const rules = require('../data/hon-hoan.json');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  const hh = makeHonHoan({ send, save: () => {} });
  const ws = { ready: true, role: { id: 9, inventory: { slots: [] } } };
  return { hh, ws, sent };
}
function give(ws, id, count) { ws.role.inventory.slots.push({ slot: 100 + ws.role.inventory.slots.length, id, count }); }

// S 3161: i32 who, u8 open, i32 lv, i32 needUp, i32 skillLv, i32 needBreak, i32 needGuard,
//         f64 bao, f64 ne, f64 wg, f64 wf, u8 slotCount,
//         slotCount*(i16 pos, u8 open, i32 unlock, i32 tier, u8 hasInst), i32 pick
function parseState(b) {
  let o = 0;
  const who = b.readInt32BE(o); o += 4; const open = b[o++]; const lv = b.readInt32BE(o); o += 4;
  const needUp = b.readInt32BE(o); o += 4; const skillLv = b.readInt32BE(o); o += 4;
  const needBreak = b.readInt32BE(o); o += 4; const needGuard = b.readInt32BE(o); o += 4;
  const bao = b.readDoubleBE(o); o += 8; const ne = b.readDoubleBE(o); o += 8;
  const wg = b.readDoubleBE(o); o += 8; const wf = b.readDoubleBE(o); o += 8;
  const n = b[o++]; const slots = [];
  for (let i = 0; i < n; i++) {
    const pos = b.readInt16BE(o); o += 2; const sopen = b[o++]; const unlock = b.readInt32BE(o); o += 4;
    const tier = b.readInt32BE(o); o += 4; const hasInst = b[o++];
    slots.push({ pos, open: sopen === 1, unlock, tier, hasInst });
  }
  const pick = b.readInt32BE(o); o += 4;
  assert.equal(o, b.length, 'S 3161 fully consumed');
  return { who, open, lv, needUp, skillLv, needBreak, needGuard, bao, ne, wg, wf, slots, pick };
}

test('codec enforces the decoded C body sizes', () => {
  for (const [id, n] of [[0xc58, 0], [0xc5a, 0], [0xc5b, 1], [0xc5c, 5], [0xc5d, 5], [0xc5e, 2]]) {
    assert.doesNotThrow(() => validate(id, Buffer.alloc(n)));
    assert.throws(() => validate(id, Buffer.alloc(n + 1)), /length/);
  }
});

test('login is dormant for a fresh role (lv 0)', () => {
  const s = setup();
  s.hh.login(s.ws);
  assert.equal(s.sent.length, 0);
});

test('Open round-trips an empty state with 6 cells', () => {
  const s = setup();
  s.hh.handle(s.ws, 0xc58, Buffer.alloc(0));
  const st = parseState(s.sent.at(-1).body);
  assert.equal(st.who, 9); assert.equal(st.lv, 0); assert.equal(st.slots.length, rules.cells);
  assert.equal(st.slots[0].open, false, 'cell 1 closed until lv 30');
  assert.equal(st.slots[0].tier, rules.cellTiers[0]);
  for (const sl of st.slots) assert.equal(sl.hasInst, 0, 'socketing is a no-op; no inst echoed');
});

test('Up spends Hồn Nguyên Đơn and raises the level; a x10 gate blocks Up until Break', () => {
  const s = setup();
  give(s.ws, rules.materials.upgrade, 100);
  s.hh.handle(s.ws, 0xc5a, Buffer.alloc(0));
  assert.equal(s.ws.role.honhoan.lv, 1);
  // Jump to the gate and confirm Up is blocked there (needBreak>0, lv unchanged).
  s.ws.role.honhoan.lv = 10;
  s.hh.handle(s.ws, 0xc5a, Buffer.alloc(0));
  const st = parseState(s.sent.at(-1).body);
  assert.equal(st.lv, 10, 'still at the gate');
  assert.equal(st.needBreak, rules.breakCost);
  assert.equal(st.needUp, 0, 'cannot upgrade while a gate blocks');
});

test('Break at a gate spends Đột Phá Hồn Lực; success advances, guard prevents the drop', () => {
  const s = setup();
  give(s.ws, rules.materials.break, 50);
  give(s.ws, rules.materials.guard, 50);
  s.ws.role.honhoan = { lv: 10, broken: [], skill: 0, cells: {} };
  // Guarded break: level never drops below the gate regardless of the roll.
  s.hh.handle(s.ws, 0xc5b, Buffer.from([1]));
  assert.ok(s.ws.role.honhoan.lv >= 10, 'guarded break keeps the level');
  // The break material was consumed.
  const left = s.ws.role.inventory.slots.filter(it => it.id === rules.materials.break).reduce((a, it) => a + it.count, 0);
  assert.ok(left < 50);
});

test('Unlock opens a Hồn Cốt cell 5/6 with Hồn Cốt Khải Giới', () => {
  const s = setup();
  give(s.ws, rules.materials.cellUnlock, 1);
  s.ws.role.honhoan = { lv: 100, broken: [10, 20], skill: 0, cells: {} };
  const b = Buffer.alloc(2); b.writeInt16BE(5, 0);
  s.hh.handle(s.ws, 0xc5e, b);
  assert.equal(s.ws.role.honhoan.cells[5], true);
  const st = parseState(s.sent.at(-1).body);
  assert.equal(st.slots.find(sl => sl.pos === 5).open, true);
});

test('Pick selects an unlocked Hồn Vực skill; the socket Move is a safe no-op', () => {
  const s = setup();
  s.ws.role.honhoan = { lv: 100, broken: [], skill: 0, cells: {} };
  const skill = rules.skills[0];
  const b = Buffer.alloc(5); b.writeInt32BE(skill, 0);
  s.hh.handle(s.ws, 0xc5c, b);
  assert.equal(s.ws.role.honhoan.skill, skill);
  assert.equal(parseState(s.sent.at(-1).body).pick, skill);
  // Move (socket) only re-pushes state; cells stay empty.
  const mv = Buffer.alloc(5); mv.writeInt16BE(1, 0); mv[2] = 9; mv.writeInt16BE(100, 3);
  s.hh.handle(s.ws, 0xc5d, mv);
  assert.ok(parseState(s.sent.at(-1).body).slots.every(sl => sl.hasInst === 0));
});

test('persistence round-trips through re-init', () => {
  const s = setup();
  s.ws.role.honhoan = { lv: 33, broken: [10, 20, 30], skill: rules.skills[0], cells: { 5: true } };
  const copy = JSON.parse(JSON.stringify(s.ws.role));
  const h = makeHonHoan({ send: () => {}, save: () => {} }).init(copy);
  assert.equal(h.lv, 33); assert.deepEqual(h.broken, [10, 20, 30]); assert.equal(h.cells[5], true);
});
