const { test } = require("node:test"),
  assert = require("node:assert/strict");
const create = require("../src/gameplay/prestige.cjs");
const { Writer } = require("../src/network/codec.cjs");
const shop = require("../../resolved-data/client-data/prestige.json").shop;

const listBody = (sale, goods, hash) =>
  new Writer().u8(sale).u8(goods).u32(hash).bytes();
const buyBody = (id, count) => new Writer().i32(id).u16(count).bytes();

// Mirrors `Ot` in chunk-BKKQ4JUS.
function readList(b) {
  let off = 0;
  const u8 = () => b[off++],
    i32 = () => ((off += 4), b.readInt32BE(off - 4)),
    u32 = () => ((off += 4), b.readUInt32BE(off - 4));
  const out = { sale: u8(), goods: u8(), balance: i32(), hash: u32() };
  out.same = (u8() & 1) !== 0;
  if (!out.same) {
    out.rows = [];
    for (let n = u8(); n > 0; n--)
      out.rows.push({ id: i32(), item: i32(), price: i32() });
  }
  assert.equal(off, b.length, "no trailing bytes, so the ware reader stops");
  return out;
}

const TEST_NOW = Date.parse("2026-12-04T05:00:00Z");

function harness(opts = {}) {
  const packets = [],
    granted = [];
  let saves = 0,
    changes = 0;
  const role = { level: 60, inventory: { pages: 1, slots: [] } };
  const ws = { ready: true, role };
  const m = create({
    send: (ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => saves++,
    onChange: () => changes++,
    inventory: {
      grant: (r, id, count) => (granted.push([id, count]), true),
      snapshot: () => {},
    },
    now: () => TEST_NOW,
    ...opts,
  });
  return {
    m,
    ws,
    role,
    packets,
    granted,
    saves: () => saves,
    changes: () => changes,
    last: (id) => packets.filter((p) => p.id === id).at(-1),
  };
}

test("captured shop table drives both shops and all three tabs", () => {
  const h = harness();
  assert.deepEqual(
    h.m.rows(1, 1).map((r) => r.id),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  );
  assert.equal(h.m.rows(1, 2).length, 0);
  assert.equal(h.m.rows(1, 3).length, 0);
  assert.equal(h.m.rows(2, 1).length, 12);
  assert.deepEqual(
    h.m.rows(2, 2).map((r) => r.id),
    [21, 22],
  );
  assert.deepEqual(
    h.m.rows(2, 3).map((r) => r.id),
    [24, 25, 26, 27],
  );
  assert.equal(shop.length, 30);
});

test("S2180 list, hash caching and the empty-tab case", () => {
  const h = harness();
  h.role.prestige = { siege: 500, arena: 0, week: create.weekKey(TEST_NOW) };
  h.m.handle(h.ws, 2160, listBody(1, 1, 0));
  const first = readList(h.last(2180).b);
  assert.equal(first.sale, 1);
  assert.equal(first.goods, 1);
  assert.equal(first.balance, 500);
  assert.equal(first.same, false);
  assert.equal(first.rows.length, 12);
  assert.deepEqual(first.rows[0], { id: 1, item: 102301, price: 150 });
  assert.equal(first.hash, h.m.hash(1, 1));

  // Asking again with the hash the client just cached returns no rows.
  h.m.handle(h.ws, 2160, listBody(1, 1, first.hash));
  assert.equal(readList(h.last(2180).b).same, true);
  // A different tab has its own hash.
  assert.notEqual(h.m.hash(1, 1), h.m.hash(2, 1));
  h.m.handle(h.ws, 2160, listBody(1, 2, first.hash));
  const empty = readList(h.last(2180).b);
  assert.equal(empty.same, false);
  assert.deepEqual(empty.rows, []);
  // Out-of-range sale/goods are dropped silently.
  const before = h.packets.length;
  h.m.handle(h.ws, 2160, listBody(3, 1, 0));
  h.m.handle(h.ws, 2160, listBody(1, 4, 0));
  assert.equal(h.packets.length, before);
});

test("C2161 buy spends the right prestige pool and answers S2181", () => {
  const h = harness();
  h.m.login(h.ws);
  assert.equal(h.last(936).b.readInt32BE(0), 0, "arena balance pushed on login");
  h.role.prestige.arena = 1000;
  h.role.prestige.siege = 1000;

  // Row 21 (Thẻ Thành Chiến) is an arena row priced 10.
  h.m.handle(h.ws, 2161, buyBody(21, 3));
  const ok = h.last(2181).b;
  assert.equal(ok.length, 11);
  assert.equal(ok[0], 2);
  assert.equal(ok.readInt32BE(1), 970);
  assert.equal(ok.readInt32BE(5), 21);
  assert.equal(ok.readUInt16BE(9), 3);
  assert.deepEqual(h.granted.at(-1), [723281, 3]);
  assert.equal(h.role.prestige.siege, 1000, "siege pool untouched");
  assert.equal(h.last(936).b.readInt32BE(0), 970);

  // Row 1 is a siege row priced 150.
  h.m.handle(h.ws, 2161, buyBody(1, 2));
  assert.equal(h.role.prestige.siege, 700);
  assert.ok(h.changes() > 0, "attr packet refresh requested for the siege pool");
});

test("buy validation: unknown row, count bounds, balance and bag", () => {
  const h = harness();
  h.role.prestige = { siege: 100, arena: 100, week: create.weekKey(TEST_NOW) };
  const refused = () => {
    const n = h.packets.filter((p) => p.id === 112).length;
    return n;
  };
  const before = refused();
  h.m.handle(h.ws, 2161, buyBody(9999, 1));
  h.m.handle(h.ws, 2161, buyBody(21, 0));
  h.m.handle(h.ws, 2161, buyBody(21, 1000));
  h.m.handle(h.ws, 2161, buyBody(1, 1)); // price 150 > balance 100
  assert.equal(refused() - before, 4);
  assert.equal(h.packets.some((p) => p.id === 2181), false);
  assert.equal(h.role.prestige.siege, 100);
  assert.equal(h.role.prestige.arena, 100);
  assert.equal(h.saves(), 0);

  // A full bag (or an item id the local catalog does not know) refuses without charging.
  const g = harness({
    inventory: { grant: () => false, snapshot: () => {} },
  });
  g.role.prestige = { siege: 0, arena: 500, week: create.weekKey(TEST_NOW) };
  assert.match(g.m.buy(g.ws, 21, 1), /túi|danh mục/i);
  assert.equal(g.role.prestige.arena, 500);
  assert.equal(create.constants.MAX_COUNT, 999);
});

test("award gates on level 60 and pushes the right balance packet", () => {
  const h = harness();
  h.role.level = 59;
  assert.match(h.m.award(h.ws, 1, 10), /cấp 60/);
  h.role.level = 60;
  assert.equal(h.m.award(h.ws, 1, 10), null);
  assert.equal(h.m.siege(h.role), 10);
  assert.equal(h.m.award(h.ws, 2, 25), null);
  assert.equal(h.m.arena(h.role), 25);
  assert.equal(h.last(936).b.readInt32BE(0), 25);
  assert.match(h.m.award(h.ws, 3, 1), /không hợp lệ/);
  assert.match(h.m.award(h.ws, 1, -5), /không hợp lệ/);
  assert.match(h.m.award(h.ws, 1, 1.5), /không hợp lệ/);
});

test("awardEvent routes every sampled event to the right pool", () => {
  const h = harness();
  // Sampled local balance: the keys, not the numbers, are the contract with a future
  // siege/arena module. Each one still has to land in the pool its event belongs to.
  for (const [event, sale] of Object.entries(create.earnSale)) {
    const g = harness();
    assert.equal(g.m.awardEvent(g.ws, event), null, event);
    assert.equal(g.m.balance(g.role, sale), create.earn[event]);
    assert.equal(g.m.balance(g.role, sale === 1 ? 2 : 1), 0, "the other pool is untouched");
  }
  assert.equal(h.m.awardEvent(h.ws, "siegeKill", 7), null);
  assert.equal(h.m.siege(h.role), create.earn.siegeKill * 7);
  assert.match(h.m.awardEvent(h.ws, "nothingLikeThis"), /không hợp lệ/);
  assert.match(h.m.awardEvent(h.ws, "siegeKill", 0), /không hợp lệ/);
  assert.match(h.m.awardEvent(h.ws, "siegeKill", 1.5), /không hợp lệ/);
  // The level gate is the client's own shop hint, and it is not quest-based.
  h.role.level = 59;
  assert.match(h.m.awardEvent(h.ws, "arenaWin"), /cấp 60/);
  // Everything a siege/arena module needs is reachable from the module surface.
  assert.deepEqual(Object.keys(h.m.earn).sort(), Object.keys(create.earnSale).sort());
});

test("prestige resets at Monday 00:00 (UTC+7)", () => {
  assert.equal(create.weekKey(Date.parse("2026-12-04T05:00:00Z")), "2026-11-30");
  // 2026-12-06 18:00Z is already Monday 2026-12-07 01:00 at UTC+7.
  assert.equal(create.weekKey(Date.parse("2026-12-06T18:00:00Z")), "2026-12-07");
  let clock = Date.parse("2026-12-04T05:00:00Z");
  const h = harness({ now: () => clock });
  h.m.init(h.role);
  h.role.prestige.siege = 900;
  h.role.prestige.arena = 800;
  h.m.init(h.role);
  assert.equal(h.role.prestige.siege, 900, "same week keeps the balance");
  clock = Date.parse("2026-12-07T01:00:00Z");
  h.m.init(h.role);
  assert.deepEqual(h.role.prestige, { week: "2026-12-07", siege: 0, arena: 0 });
});

test("arenaPool hands the Luận Kiếm pool to the arena module", () => {
  const h = harness({
    arenaPool: {
      get: (r) => r.arena.prestige,
      set: (r, v) => (r.arena.prestige = v),
    },
  });
  h.role.arena = { prestige: 100 };
  h.m.login(h.ws);
  assert.equal(
    h.packets.some((p) => p.id === 936),
    false,
    "936 stays with the arena module",
  );
  assert.equal(h.m.arena(h.role), 100);
  assert.equal(h.m.buy(h.ws, 21, 4), null); // row 21 costs 10
  assert.equal(h.role.arena.prestige, 60);
  assert.equal(h.role.prestige.arena, 0, "the module's own field is left alone");
  assert.equal(h.last(2181).b.readInt32BE(1), 60);
  h.m.handle(h.ws, 2160, listBody(2, 2, 0));
  assert.equal(readList(h.last(2180).b).balance, 60);
  // The Thành Chiến pool still lives on the role.
  assert.equal(h.m.award(h.ws, 1, 7), null);
  assert.equal(h.role.prestige.siege, 7);
});

test("fixed inbound body sizes and unknown packets", () => {
  const h = harness();
  assert.deepEqual(create.packets.sizes, { 2160: 6, 2161: 6 });
  assert.throws(() => h.m.handle(h.ws, 2160, Buffer.alloc(5)), /length/);
  assert.throws(() => h.m.handle(h.ws, 2161, Buffer.alloc(7)), /length/);
  assert.equal(h.m.handle(h.ws, 2180, Buffer.alloc(6)), false);
  h.ws.ready = false;
  const before = h.packets.length;
  assert.equal(h.m.handle(h.ws, 2160, listBody(1, 1, 0)), true);
  assert.equal(h.packets.length, before);
});
