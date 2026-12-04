// Lục Long + Kim Phụng Điêu, newer build 29ee050459b0 (C 3154, S 3155/3156).
// Pure test: S 3155/3156 parsed exactly as the client readers K/z (chunk-RNZ24AE2.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, validate } = require('../src/network/codec.cjs');
const makeLucLong = require('../src/gameplay/luc-long.cjs');
const rules = require('../data/luc-long.json');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  const ll = makeLucLong({ send, save: () => {} });
  const ws = { ready: true, role: { id: 5 } };
  return { ll, ws, sent };
}
// S 3155: u8 long, u8 dieu, i32, i32
function parseState(b) { assert.equal(b.length, 10); return { long: b[0] === 1, dieu: b[1] === 1, a: b.readInt32BE(2), c: b.readInt32BE(6) }; }
// S 3156: u8 slotCount, slots*(i32 pos,u8 slot,i32 ma0,i32 mon10,i32 skill), u16 monCount, mon*(...), i32 voCongMax
function parseCfg(b) {
  let o = 0; const sn = b[o++]; const slots = [];
  for (let i = 0; i < sn; i++) {
    const pos = b.readInt32BE(o); o += 4; const slot = b[o++]; const ma0 = b.readInt32BE(o); o += 4;
    const mon10 = b.readInt32BE(o); o += 4; const skill = b.readInt32BE(o); o += 4;
    slots.push({ pos, slot, ma0, mon10, skill });
  }
  const mn = b.readUInt16BE(o); o += 2; const mon = [];
  for (let i = 0; i < mn; i++) {
    const monId = b.readInt32BE(o); o += 4; const star = b[o++];
    const f = () => { const v = b.readDoubleBE(o); o += 8; return v; };
    const attack = f(), defence = f(), crit = f(), dodge = f(), hp = f(); const voCong = b.readInt32BE(o); o += 4;
    mon.push({ monId, star, attack, defence, crit, dodge, hp, voCong });
  }
  const voCongMax = b.readInt32BE(o); o += 4;
  assert.equal(o, b.length, 'S 3156 fully consumed');
  return { slots, mon, voCongMax };
}

test('codec enforces the empty C 3154 body', () => {
  assert.doesNotThrow(() => validate(0xc52, Buffer.alloc(0)));
  assert.throws(() => validate(0xc52, Buffer.alloc(1)), /length/);
});

test('login is dormant for a role owning no dragon', () => {
  const s = setup();
  s.ll.login(s.ws);
  assert.equal(s.sent.length, 0);
});

test('Open on an unowned role: State {0,0} and an empty Cfg', () => {
  const s = setup();
  s.ll.handle(s.ws, 0xc52, Buffer.alloc(0));
  const st = parseState(s.sent.find(p => p.id === 0xc53).body);
  assert.equal(st.long, false); assert.equal(st.dieu, false);
  const cfg = parseCfg(s.sent.find(p => p.id === 0xc54).body);
  assert.equal(cfg.slots.length, 0); assert.equal(cfg.mon.length, 0); assert.equal(cfg.voCongMax, 0);
});

test('owning Lục Long: State {1,0} and the captured 6-slot config', () => {
  const s = setup();
  s.ll.init(s.ws.role).long = true;
  s.ll.handle(s.ws, 0xc52, Buffer.alloc(0));
  const st = parseState(s.sent.find(p => p.id === 0xc53).body);
  assert.equal(st.long, true); assert.equal(st.dieu, false);
  const cfg = parseCfg(s.sent.find(p => p.id === 0xc54).body);
  assert.equal(cfg.slots.length, rules.kinds.long.skills.length);
  assert.equal(cfg.slots[0].skill, rules.kinds.long.skills[0]);
  assert.equal(cfg.slots[0].mon10, rules.kinds.long.mon10[0]);
});

test('login pushes once the role owns a dragon; persistence round-trips', () => {
  const s = setup();
  s.ll.init(s.ws.role).dieu = true;
  s.ll.login(s.ws);
  assert.ok(s.sent.some(p => p.id === 0xc53));
  const copy = JSON.parse(JSON.stringify(s.ws.role));
  assert.equal(makeLucLong({ send: () => {} }).init(copy).dieu, true);
});

test('handle leaves foreign packets alone', () => {
  const s = setup();
  assert.equal(s.ll.handle(s.ws, 0x6e, Buffer.alloc(0)), false);
});
