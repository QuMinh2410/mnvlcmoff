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

test('Lục Long unlock & upgrade consume Long Thần Thạch / Bùa Cường Hóa and respect safe mode', () => {
  const role = {
    id: 9,
    inventory: {
      pages: 2,
      slots: [
        { slot: 100, id: 722444, count: 50 }, // Long Thần Thạch
        { slot: 101, id: 721637, count: 20 }, // Bùa Cường Hóa
      ],
    },
  };
  const u = makeLucLong.unlock(role, 'long', 0);
  assert.equal(u.ok, true);
  assert.equal(role.luclong.stars.long[0], 0);
  assert.equal(role.luclong.long, true);

  // Guaranteed success (random=0)
  const up1 = makeLucLong.upgrade(role, 'long', 0, { safe: false, random: () => 0 });
  assert.equal(up1.ok, true);
  assert.equal(up1.success, true);
  assert.equal(role.luclong.stars.long[0], 1);

  // Safe fail (random=0.99): stays at 1★
  const failSafe = makeLucLong.upgrade(role, 'long', 0, { safe: true, random: () => 0.99 });
  assert.equal(failSafe.ok, true);
  assert.equal(failSafe.success, false);
  assert.equal(role.luclong.stars.long[0], 1);

  // Unsafe fail (random=0.99): drops to 0★
  const failUnsafe = makeLucLong.upgrade(role, 'long', 0, { safe: false, random: () => 0.99 });
  assert.equal(failUnsafe.ok, true);
  assert.equal(failUnsafe.success, false);
  assert.equal(role.luclong.stars.long[0], 0);
});

test('Lục Long + Kim Phụng Điêu max 10★ deliver max-scale stats, +1170 skill tiers, and 10★ combat procs', () => {
  const skillStats = require('../src/combat/skill-stats.cjs');
  const { ACTIONS } = require('../src/admin/actions.cjs');
  const role = { id: 10, known: { 51011: { level: 5, slot: 1 } }, inventory: { pages: 1, slots: [] } };

  ACTIONS['luc-long'].run(role, { maxAll: true });
  const bd = makeLucLong.breakdown(role);
  assert.equal(bd.totals.voCong, 5500000);
  assert.ok(bd.totals.atk > 750_000_000, `expected >750M atk, got ${bd.totals.atk}`);
  assert.ok(bd.totals.hp > 1_700_000_000, `expected >1.7B hp, got ${bd.totals.hp}`);
  assert.ok(skillStats.bonus(role, 51011) >= 5500000, 'skill-stats.bonus includes +5,500,000 Lục Long tiers');

  // Verify 10★ combat procs trigger (Tứ Long root 5s, Lục Long Tỏa Hồn +25%, Phong Điêu heal 10%)
  const proc = makeLucLong.procCombat(role, 1_000_000, { now: () => 100000, random: () => 0.01 });
  assert.equal(proc.rootMs, 5000);
  assert.equal(proc.toaHonMs, 5000);
  assert.equal(proc.extraDamage, 250000);
  assert.equal(proc.heal, 100000);
  assert.equal(proc.messages.length, 3);

  // Clear resets everything back to 0
  ACTIONS['luc-long'].run(role, { clear: true });
  assert.equal(makeLucLong.skillBonus(role), 0);
  assert.deepEqual(makeLucLong.add(role), [0, 0, 0, 0, 0, 0, 0]);
});

test('Lục Long active skills require unlocked form and enforce per-slot cooldown', () => {
  const role = { id: 11, inventory: { pages: 1, slots: [] } };
  const locked = makeLucLong.checkCast(role, 'long', 5, { now: () => 1000 });
  assert.equal(locked.ok, false);

  makeLucLong.setStar(role, 'long', 5, 10);
  const first = makeLucLong.checkCast(role, 'long', 5, { now: () => 1000 });
  assert.equal(first.ok, true);
  assert.equal(first.form.name, 'Lục Long Thời Thừa');
  assert.equal(first.cfg.toaHonMs, 5000);

  const onCd = makeLucLong.checkCast(role, 'long', 5, { now: () => 5000 });
  assert.equal(onCd.ok, false);
  assert.ok(onCd.cooldownLeftMs > 0);

  const ready = makeLucLong.checkCast(role, 'long', 5, { now: () => 20000 });
  assert.equal(ready.ok, true);
});


