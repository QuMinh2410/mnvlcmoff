// Thẻ may mắn / Bùa May Mắn (luckycard.cjs). In build 7c1bebf98598 this is the 属性打造卡
// attribute-forging card, not a lucky draw. Its text: five lines of the same attribute become six.
// The lines are the item's `opts` that Tẩy luyện (equip-upgrade.cjs) rolls as {type, val}.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const create = require("../src/gameplay/luckycard.cjs");
const { Writer } = require("../src/network/codec.cjs");
const { itemDefinitions } = require("../src/gameplay/inventory.cjs");

const { C_FORGE, S_OPEN, S_RESULT, NEED_LINES, TARGET_LINES } = create.packets;
const CARD_ID = create.CARD_ID;
const EQUIP = itemDefinitions.find((d) => d.kind === 2); // a real equipment id
const CONSUMABLE = itemDefinitions.find((d) => d.kind === 1 && d.id !== CARD_ID);
const CARD = { slot: 101, id: CARD_ID, count: 2 };

function readResult(b) { return { ok: b.readUInt8(0) === 1, slot: b.readInt16BE(1) }; } // OG

function harness(slots = []) {
  const packets = [];
  let saves = 0;
  const role = { id: 1, name: "LK", inventory: { pages: 2, slots: slots.map((s) => ({ ...s })) } };
  const m = create({
    send: (_ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => saves++, inventory: { snapshot() {} }, onChange() {},
  });
  return { m, ws: { ready: true, role }, role, packets, saves: () => saves,
    last: (id) => packets.filter((p) => p.id === id).at(-1)?.b,
    text: () => { const p = packets.filter((p) => p.id === 112).at(-1); return p ? p.b.subarray(3).toString() : ""; },
    forge: (id, slot) => m.handle({ ready: true, role }, C_FORGE, new Writer().i32(id).i16(slot).bytes()) };
}
const lines = (type, vals) => vals.map((val) => ({ type, val }));

test("Bùa May Mắn is a catalog item named by the client", () => {
  const def = itemDefinitions.find((d) => d.id === CARD_ID);
  assert.ok(def, "the card has a catalog definition");
  assert.equal(def.name, "Bùa May Mắn");
  assert.ok(def.buyPrice > 0, "it can be bought");
});

test("the result reader round-trips at the client's size", () => {
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1 }, CARD]);
  h.forge(EQUIP.id, 100);
  const b = h.last(S_RESULT);
  assert.equal(b.length, 3, "u8 ok + i16 slot");
  assert.equal(readResult(b).slot, 100);
});

test("a non-equipment slot is rejected", () => {
  const h = harness([{ slot: 100, id: CONSUMABLE.id, count: 5 }, CARD]);
  h.forge(CONSUMABLE.id, 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, false);
  assert.match(h.text(), /không phải trang bị/);
});

test("equipment without five lines of one type is refused and keeps the card", () => {
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1, opts: [...lines(1, [10, 20, 30, 40]), ...lines(2, [5])] }, CARD]);
  h.forge(EQUIP.id, 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, false);
  assert.match(h.text(), /5 dòng thuộc tính giống nhau/);
  assert.equal(h.role.inventory.slots.find((s) => s.id === CARD_ID).count, 2, "no card spent");
});

test("using the card opens the panel; other items are not claimed", () => {
  const h = harness();
  assert.equal(h.m.use(h.ws, { id: CARD_ID }), true);
  assert.equal(h.last(S_OPEN).length, 0, "the open packet is empty");
  assert.equal(h.m.use(h.ws, { id: EQUIP.id }), false);
});

test("forgeable() matches lines by attribute type", () => {
  assert.equal(create.forgeable({ opts: lines(3, [10, 20, 30, 40, 50]) }), true, "five of one type, values differ");
  assert.equal(create.forgeable({ opts: [...lines(3, [10, 20, 30, 40]), ...lines(4, [9])] }), false);
  assert.equal(create.forgeable({ opts: lines(3, [1, 2, 3, 4, 5, 6]) }), false, "already six of one type");
  assert.equal(create.forgeable({ opts: [1, 1, 1, 1, 1] }), true, "bare numbers count as their own type");
  assert.equal(create.forgeable({ opts: [] }), false);
  assert.equal(create.forgeable({}), false);
});

test("five lines of one type forge to six at the best value, spending one card", () => {
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1, opts: lines(5, [100, 400, 250, 300, 150]) }, CARD]);
  h.forge(EQUIP.id, 100);
  const it = h.role.inventory.slots.find((s) => s.slot === 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, true);
  assert.equal(it.opts.length, TARGET_LINES);
  assert.ok(it.opts.every((o) => o.type === 5), "all six share the type");
  assert.equal(Math.max(...it.opts.map((o) => o.val)), 400);
  assert.equal(it.opts.filter((o) => o.val === 400).length, 2, "the new line takes the best value");
  assert.equal(h.role.inventory.slots.find((s) => s.id === CARD_ID).count, 1, "one card spent");
  assert.match(h.text(), /thành công/i);
  assert.ok(h.saves() > 0);
});

test("without a card the forge is refused", () => {
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1, opts: lines(5, [1, 2, 3, 4, 5]) }]);
  h.forge(EQUIP.id, 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, false);
  assert.match(h.text(), /Bùa May Mắn/);
  assert.equal(h.role.inventory.slots.find((s) => s.slot === 100).opts.length, NEED_LINES, "the item is unchanged");
});
