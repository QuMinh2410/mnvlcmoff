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
  assert.deepEqual(create.packets.sizes, { 1123: 2, 1124: 3 });
  assert.throws(() => h.m.handle(h.ws, 1123, Buffer.alloc(3)), /length/);
  assert.throws(() => h.m.handle(h.ws, 1124, Buffer.alloc(2)), /length/);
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

test("set() clamps to the captured cap and clear() removes the attribute", () => {
  const h = harness(),
    it = h.item();
  assert.equal(h.m.set(it, 2, 99), null);
  assert.equal(it.cvVal, 4);
  assert.equal(h.m.set(it, 9, 1), "Chiến Văn không hợp lệ.");
  h.m.clear(it);
  assert.deepEqual(create.attribute(it), { kind: 0, value: 0 });
});
