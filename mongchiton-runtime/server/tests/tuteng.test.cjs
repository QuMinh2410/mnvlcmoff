const { test } = require("node:test"),
  assert = require("node:assert/strict");
const create = require("../src/gameplay/tuteng.cjs");
const { Writer } = require("../src/network/codec.cjs");
const defs = require("../src/gameplay/inventory.cjs").itemDefinitions;

const gear = defs.find((d) => d.kind === 2 && d.position > 0 && d.position < 21);
const infoBody = (slot) => new Writer().i16(slot).bytes();
const useBody = (slot, kind) => new Writer().i16(slot).u8(kind).bytes();

function harness(opts = {}) {
  const packets = [];
  let saves = 0,
    snapshots = 0;
  const role = {
    level: 60,
    copper: 50000000,
    inventory: {
      pages: 1,
      slots: [{ slot: 100, id: gear.id, count: 1, cvType: 3, cvVal: 5 }],
    },
  };
  const ws = { ready: true, role };
  const m = create({
    send: (ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => saves++,
    inventory: { snapshot: () => snapshots++, body: () => {} },
    ...opts,
  });
  return {
    m,
    ws,
    role,
    packets,
    item: () => role.inventory.slots.find((it) => it.slot === 100),
    saves: () => saves,
    snapshots: () => snapshots,
    last: (id) => packets.filter((p) => p.id === id).at(-1),
  };
}

test("caps come from the captured panel guide text, not from code", () => {
  assert.deepEqual(create.caps(), { 1: 5, 2: 4, 3: 5, 4: 4 });
  const guide = require("../../resolved-data/client-data/tuteng.json").text[
    "TutengShuxingTihuankaPanel#玩家装备图腾属性达到梦幻满值忽视防御最高伤害反弹伤害减免攻击"
  ];
  assert.deepEqual(guide.match(/\d+(?=\s*%)/g), ["5", "4", "4", "5"]);
});

test("C1123 answers with the slot's warpaint, and refuses non-equipment", () => {
  const h = harness();
  h.m.handle(h.ws, 1123, infoBody(100));
  const info = h.last(1126);
  assert.equal(info.b.length, 4);
  assert.equal(info.b[0], 1);
  assert.equal(info.b.readInt16BE(1), 100);
  assert.equal(info.b[3], 3);

  h.role.inventory.slots.push({ slot: 101, id: 900001, count: 5 });
  h.m.handle(h.ws, 1123, infoBody(101));
  assert.equal(h.last(1126).b[0], 0);
  assert.ok(h.last(112), "player gets a Vietnamese notice");

  // Worn slots are not pickable from the panel's bag picker.
  h.m.handle(h.ws, 1123, infoBody(1));
  assert.equal(h.last(1126).b[0], 0);
});

test("C1124 swaps a maxed warpaint and rejects every other case", () => {
  const h = harness();
  // Same kind.
  h.m.handle(h.ws, 1124, useBody(100, 3));
  assert.equal(h.last(1127).b[0], 0);
  assert.equal(h.item().cvType, 3);
  // Unknown kind.
  h.m.handle(h.ws, 1124, useBody(100, 7));
  assert.equal(h.last(1127).b[0], 0);
  // Not maxed yet.
  h.item().cvVal = 4;
  h.m.handle(h.ws, 1124, useBody(100, 1));
  assert.equal(h.last(1127).b[0], 0);
  assert.equal(h.item().cvType, 3);
  // No warpaint at all.
  h.item().cvType = 0;
  h.item().cvVal = 0;
  h.m.handle(h.ws, 1124, useBody(100, 1));
  assert.equal(h.last(1127).b[0], 0);
  assert.equal(h.saves(), 0);
  // Maxed Bạch Hổ -> Thanh Long, which arrives at the new kind's own cap.
  h.item().cvType = 3;
  h.item().cvVal = 5;
  h.m.handle(h.ws, 1124, useBody(100, 2));
  const res = h.last(1127);
  assert.equal(res.b.length, 3);
  assert.equal(res.b[0], 1);
  assert.equal(res.b.readInt16BE(1), 100);
  assert.equal(h.item().cvType, 2);
  assert.equal(h.item().cvVal, 4);
  assert.equal(h.saves(), 1);
  assert.equal(h.snapshots(), 1);
  // The attribute survives a persistence round trip.
  const restored = JSON.parse(JSON.stringify(h.role));
  assert.deepEqual(create.attribute(restored.inventory.slots[0]), {
    kind: 2,
    value: 4,
  });
});

test("the replacement card is consumed when its item id is configured", () => {
  const h = harness({ cardItemId: 900013 });
  h.m.handle(h.ws, 1124, useBody(100, 1));
  assert.equal(h.last(1127).b[0], 0, "no card in the bag");
  assert.equal(h.item().cvType, 3);
  h.role.inventory.slots.push({ slot: 101, id: 900013, count: 2 });
  h.m.handle(h.ws, 1124, useBody(100, 1));
  assert.equal(h.last(1127).b[0], 1);
  assert.equal(h.item().cvType, 1);
  assert.equal(
    h.role.inventory.slots.find((it) => it.id === 900013).count,
    1,
    "one card spent",
  );
  // Using the card item opens the panel with S1125.
  assert.equal(h.m.use(h.ws, { id: 900013 }), true);
  assert.equal(h.last(1125).b.length, 0);
});

test("fixed inbound body sizes and unknown packets", () => {
  const h = harness();
  assert.deepEqual(create.packets.sizes, {
    1123: 2,
    1124: 3,
    700: 7,
    707: 7,
    708: 4,
  });
  assert.throws(() => h.m.handle(h.ws, 1123, Buffer.alloc(3)), /length/);
  assert.throws(() => h.m.handle(h.ws, 1124, Buffer.alloc(2)), /length/);
  assert.throws(() => h.m.handle(h.ws, 700, Buffer.alloc(6)), /length/);
  assert.throws(() => h.m.handle(h.ws, 707, Buffer.alloc(8)), /length/);
  assert.throws(() => h.m.handle(h.ws, 708, Buffer.alloc(3)), /length/);
  assert.equal(h.m.handle(h.ws, 1125, Buffer.alloc(0)), false);
  h.ws.ready = false;
  const before = h.packets.length;
  assert.equal(h.m.handle(h.ws, 1123, infoBody(100)), true);
  assert.equal(h.packets.length, before, "nothing before scene ready");
});

test("worn warpaints sum into combat bonuses, bag ones do not", () => {
  const h = harness();
  h.role.inventory.slots = [
    { slot: 1, id: gear.id, count: 1, cvType: 1, cvVal: 5 },
    { slot: 3, id: gear.id, count: 1, cvType: 1 | 0x80, cvVal: 5 },
    { slot: 9, id: gear.id, count: 1, cvType: 4, cvVal: 4 },
    { slot: 100, id: gear.id, count: 1, cvType: 2, cvVal: 4 },
  ];
  assert.deepEqual(h.m.bonuses(h.role), {
    attackPct: 10,
    reflectPct: 0,
    ignoreDefPct: 0,
    reducePct: 4,
  });
  assert.deepEqual(create.bonuses({}), {
    attackPct: 0,
    reflectPct: 0,
    ignoreDefPct: 0,
    reducePct: 0,
  });
});

// ---- Engraving: C700 op 14 / C707 / C708 op 14, S720-S723. -------------------------
const { MAT_TOTEM, MAT_SOUL, OP_ENGRAVE, RATE, COPPER, MATERIAL } = create.engrave;
const infoReq = (slot) => new Writer().u8(OP_ENGRAVE).i16(slot).i32(0).bytes();
const engraveReq = (slot, material, extra) =>
  new Writer().i16(slot).i32(material).u8(extra).bytes();
const agreeReq = (slot, yes) =>
  new Writer().u8(OP_ENGRAVE).i16(slot).u8(yes).bytes();
// Stocks the bag for an engrave attempt and clears the starting warpaint.
function forge(h, { value = 0, totem = 20, soul = 2 } = {}) {
  const it = h.item();
  if (value) {
    it.cvType = 1;
    it.cvVal = value;
  } else {
    delete it.cvType;
    delete it.cvVal;
  }
  h.role.inventory.slots = h.role.inventory.slots.filter((v) => v.slot < 101);
  if (totem)
    h.role.inventory.slots.push({ slot: 101, id: MAT_TOTEM, count: totem });
  if (soul) h.role.inventory.slots.push({ slot: 102, id: MAT_SOUL, count: soul });
  return it;
}
const rolls = (...values) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

test("the engrave materials and opcodes are the captured ones", () => {
  assert.equal(MAT_TOTEM, 9108, "x.Totem in chunk-XO7GRDPU");
  assert.equal(MAT_SOUL, 1006, "x.SoulCharm in chunk-XO7GRDPU");
  assert.equal(OP_ENGRAVE, 14, "r.Engrave in chunk-XO7GRDPU");
  // Local balance: every step up must cost more and succeed less often.
  for (let i = 1; i < RATE.length; i++) {
    assert.ok(RATE[i] < RATE[i - 1], "rate falls");
    assert.ok(COPPER[i] > COPPER[i - 1], "copper rises");
    assert.ok(MATERIAL[i] >= MATERIAL[i - 1], "material rises");
  }
});

test("S720 reports the captured material and the sampled cost for the next step", () => {
  const h = harness();
  forge(h, { value: 2 });
  h.m.handle(h.ws, 700, infoReq(100));
  const b = h.last(720).b;
  assert.equal(b.length, 1 + 2 + 4 * 7);
  assert.equal(b[0], OP_ENGRAVE);
  assert.equal(b.readInt16BE(1), 100);
  assert.equal(b.readInt32BE(3), gear.id);
  assert.equal(b.readInt32BE(7), RATE[2]);
  assert.equal(b.readInt32BE(11), COPPER[2]);
  assert.equal(b.readInt32BE(15), MAT_TOTEM);
  assert.equal(b.readInt32BE(19), MATERIAL[2]);
  // An empty slot answers with itemId 0 rather than going silent.
  h.m.handle(h.ws, 700, infoReq(150));
  assert.equal(h.last(720).b.readInt32BE(3), 0);
});

test("engrave charges copper and Đồ Chiến Văn, and refuses when either is short", () => {
  const h = harness({ random: rolls(0) });
  forge(h, { totem: 0, soul: 0 });
  h.m.handle(h.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  assert.match(h.last(112).b.toString("utf8", 3), /Đồ Chiến Văn/);
  assert.equal(h.last(722).b[1], 0);
  assert.equal(h.saves(), 0);

  forge(h);
  h.role.copper = 10;
  h.m.handle(h.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  assert.match(h.last(112).b.toString("utf8", 3), /đồng/);
  assert.equal(h.saves(), 0);

  h.role.copper = COPPER[0] + 7;
  h.m.handle(h.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  assert.equal(h.role.copper, 7, "exactly the sampled copper is taken");
  assert.equal(
    h.role.inventory.slots.find((v) => v.id === MAT_TOTEM).count,
    20 - MATERIAL[0],
  );
});

test("a successful engrave goes through the old/new Confirm and C708 writes it", () => {
  // roll 0 < rate, then pick the second warpaint kind (Chu Tước, cap 4).
  const h = harness({ random: rolls(0, 0.3) });
  forge(h, { value: 2 });
  h.m.handle(h.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  const c = h.last(723).b;
  assert.equal(c[0], OP_ENGRAVE);
  assert.equal(c.readInt16BE(1), 100);
  assert.equal(c[3], 1, "the old attribute is present");
  assert.equal(c[4], 1, "old kind: Thanh Long");
  assert.equal(c.readInt32BE(5), 2);
  assert.equal(c.readInt32BE(9), 5, "old cap, from the captured panel guide");
  assert.equal(c[13], 1);
  assert.equal(c[14], 2, "new kind: Chu Tước");
  assert.equal(c.readInt32BE(15), 3, "one sampled step up");
  assert.equal(c.readInt32BE(19), 4, "Chu Tước's captured cap");
  // Nothing is written until the player agrees.
  assert.equal(h.item().cvType, 1);
  assert.equal(h.item().cvVal, 2);

  h.m.handle(h.ws, 708, agreeReq(100, 1));
  assert.equal(h.last(722).b[1], 1);
  assert.equal(h.item().cvType, 2);
  assert.equal(h.item().cvVal, 3);
  // A second agree has nothing pending.
  h.m.handle(h.ws, 708, agreeReq(100, 1));
  assert.equal(h.last(722).b[1], 0);

  // Refusing keeps the old attribute (the materials stay spent).
  const g = harness({ random: rolls(0, 0.3) });
  forge(g, { value: 2 });
  g.m.handle(g.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  g.m.handle(g.ws, 708, agreeReq(100, 0));
  assert.equal(g.last(722).b[1], 1, "the refusal itself is a valid answer");
  assert.equal(g.item().cvType, 1);
  assert.equal(g.item().cvVal, 2);
});

test("a failed engrave destroys the gear unless a Hồn Phù is used", () => {
  const h = harness({ random: rolls(0.99) });
  forge(h);
  h.m.handle(h.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  assert.equal(h.last(722).b[1], 0);
  assert.equal(
    h.role.inventory.slots.some((v) => v.id === gear.id),
    false,
    "the equipment is gone",
  );
  assert.match(h.last(112).b.toString("utf8", 3), /thất bại/);

  const g = harness({ random: rolls(0.99) });
  forge(g);
  g.m.handle(g.ws, 707, engraveReq(100, MAT_TOTEM, 1));
  assert.equal(g.last(722).b[1], 0);
  assert.ok(g.item(), "the Hồn Phù kept the equipment");
  assert.equal(g.item().cvType, undefined, "and the attempt wrote nothing");
  assert.equal(
    g.role.inventory.slots.find((v) => v.id === MAT_SOUL).count,
    1,
    "one Hồn Phù spent",
  );

  const s = harness({ random: rolls(0.99), destroyOnFail: false });
  forge(s);
  s.m.handle(s.ws, 707, engraveReq(100, MAT_TOTEM, 0));
  assert.ok(s.item(), "destroyOnFail: false softens the captured behaviour");
});

test("700 and 708 only claim op 14; the rest of the equip family falls through", () => {
  const h = harness();
  const other = new Writer().u8(1).i16(100).i32(0).bytes();
  assert.equal(h.m.handle(h.ws, 700, other), false, "op 1 = strengthen");
  assert.equal(
    h.m.handle(h.ws, 708, new Writer().u8(3).i16(100).u8(1).bytes()),
    false,
    "op 3 = reroll",
  );
  assert.equal(h.m.handle(h.ws, 707, engraveReq(100, MAT_TOTEM, 0)), true);
  h.ws.ready = false;
  const before = h.packets.length;
  assert.equal(h.m.handle(h.ws, 700, infoReq(100)), true);
  assert.equal(h.packets.length, before, "nothing before scene ready");
});

test("set() clamps to the captured cap and clear() removes the attribute", () => {
  const h = harness(),
    it = h.item();
  assert.equal(h.m.set(it, 2, 99), null);
  assert.equal(it.cvVal, 4);
  assert.equal(h.m.set(it, 9, 1), "Chiến Văn không hợp lệ.");
  h.m.clear(it);
  assert.deepEqual(create.attribute(it), { kind: 0, value: 0 });
});
