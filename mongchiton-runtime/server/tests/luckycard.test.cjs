// Thẻ may mắn / Bùa May Mắn (luckycard.cjs). In build 7c1bebf98598 this is the 属性打造卡
// attribute-forging card, NOT a lucky-draw. The server models no equipment 附加属性 (opts), so the
// forge has no substrate; the protocol is still served faithfully. These tests check the result
// reader round-trips, a non-equipment is rejected, the open packet fires, the "five identical
// lines" rule is honoured, and (future-proof) the forge works once an instance does carry opts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const create = require("../src/gameplay/luckycard.cjs");
const { Writer } = require("../src/network/codec.cjs");
const { itemDefinitions } = require("../src/gameplay/inventory.cjs");

const { C_FORGE, S_OPEN, S_RESULT, NEED_LINES, TARGET_LINES } = create.packets;
const EQUIP = itemDefinitions.find((d) => d.kind === 2); // a real equipment id
const CONSUMABLE = itemDefinitions.find((d) => d.kind === 1);

function readResult(b) { return { ok: b.readUInt8(0) === 1, slot: b.readInt16BE(1) }; } // OG

function harness(slots = []) {
  const packets = [];
  let saves = 0;
  const role = { id: 1, name: "LK", inventory: { pages: 2, slots: slots.map((s) => ({ ...s })) } };
  const m = create({
    send: (_ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => saves++, inventory: { snapshot() {} }, onChange() {},
  });
  return { m, ws: { ready: true, role }, role, packets,
    last: (id) => packets.filter((p) => p.id === id).at(-1)?.b,
    text: () => { const p = packets.filter((p) => p.id === 112).at(-1); return p ? p.b.subarray(3).toString() : ""; },
    forge: (id, slot) => m.handle({ ready: true, role }, C_FORGE, new Writer().i32(id).i16(slot).bytes()) };
}

test("the result reader round-trips at the client's size", () => {
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1 }]);
  h.forge(EQUIP.id, 100);
  const b = h.last(S_RESULT);
  assert.equal(b.length, 3, "u8 ok + i16 slot");
  assert.equal(readResult(b).slot, 100);
});

test("a non-equipment slot is rejected", () => {
  const h = harness([{ slot: 100, id: CONSUMABLE.id, count: 5 }]);
  h.forge(CONSUMABLE.id, 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, false);
  assert.match(h.text(), /không phải trang bị/);
});

test("equipment with no 附加属性 lines cannot be forged here (no substrate)", () => {
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1 }]);
  h.forge(EQUIP.id, 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, false);
  assert.match(h.text(), /dòng thuộc tính phụ/);
});

test("open() tells the client to open the ShuxingDazaoka panel", () => {
  const h = harness();
  h.m.open(h.ws);
  const b = h.last(S_OPEN);
  assert.equal(b.length, 0, "the open packet is empty");
});

test("forgeable() honours the five-identical-lines rule", () => {
  assert.equal(create.forgeable({ opts: [1, 1, 1, 1, 1] }), true);
  assert.equal(create.forgeable({ opts: [1, 1, 1, 1, 2] }), false);
  assert.equal(create.forgeable({ opts: [] }), false);
  assert.equal(create.forgeable({}), false);
});

test("future-proof: an instance that does carry five identical lines forges to six", () => {
  const line = 7;
  const h = harness([{ slot: 100, id: EQUIP.id, count: 1, opts: [line, line, line, line, line] }]);
  h.forge(EQUIP.id, 100);
  const it = h.role.inventory.slots.find((s) => s.slot === 100);
  assert.equal(readResult(h.last(S_RESULT)).ok, true);
  assert.equal(it.opts.length, TARGET_LINES);
  assert.ok(it.opts.every((o) => o === line));
  assert.match(h.text(), /thành công/i);
});
