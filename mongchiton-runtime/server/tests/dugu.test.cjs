const { test } = require("node:test"),
  assert = require("node:assert/strict");
const create = require("../src/gameplay/dugu.cjs");
const { Writer } = require("../src/network/codec.cjs");
const table = require("../../resolved-data/client-data/kungfu.json");
const { C_VIEW, C_LEARN, C_HIDDEN, C_AURA, S_STATE, S_RESULT, S_LOOK, sizes } =
  create.packets;

const byte = (v) => new Writer().u8(v).bytes();
const empty = Buffer.alloc(0);

function harness(opts = {}) {
  const { slots = [], grade = 0, lucky = 0, rolls = [], level = 70, ...rest } = opts;
  const packets = [];
  let saves = 0,
    changes = 0,
    qi = 0;
  const role = {
    id: 7,
    name: "Lệnh Hồ",
    level,
    zhenqi: { now: 100000, max: 1000000 },
    inventory: { pages: 1, slots },
    dugu: { grade, lucky, hidden: false, aura: false, hiddenPoints: [0, 0, 0, 0] },
  };
  const ws = { ready: true, role };
  let i = 0;
  const m = create({
    send: (ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => saves++,
    onChange: () => changes++,
    onZhenqi: () => qi++,
    random: () => (i < rolls.length ? rolls[i++] : 0.999999),
    ...rest,
  });
  return {
    m,
    ws,
    role,
    d: role.dugu,
    packets,
    saves: () => saves,
    changes: () => changes,
    qi: () => qi,
    last: (id) => packets.filter((p) => p.id === id).at(-1),
    text: () => {
      const p = packets.filter((p) => p.id === 112).at(-1);
      return p ? p.b.subarray(3).toString() : "";
    },
    count: (id) =>
      role.inventory.slots
        .filter((it) => it.id === id)
        .reduce((n, it) => n + it.count, 0),
  };
}

test("rows and props come from the shipped client table, not from code", () => {
  assert.equal(create.rows.length, 9);
  assert.deepEqual(
    create.rows.map((r) => r.id),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.equal(create.rows[0].name, table.dugu[0].name);
  assert.equal(table.props.duguRequiredLevel, 62);
  assert.equal(table.props.duguTicketNeed, 1000);
  assert.equal(table.props.duguHiddenPoints, 999);
  assert.equal(table.special.ticketUp, 9494);
  assert.equal(table.special.ticketDown, 9495);
  // Every row must carry the cost fields the learn handler reads.
  for (const r of create.rows)
    for (const key of ["item", "itemCount", "zhenqi", "rateShow", "luckyMax"])
      assert.ok(Number.isInteger(r[key]) && r[key] > 0, r.id + " " + key);
});

test("C762 answers with a 22-byte S771 holding the captured next-row item count", () => {
  const row = create.rows[0];
  const h = harness({
    slots: [
      { slot: 100, id: row.item, count: 7 },
      { slot: 101, id: table.special.ticketUp, count: 3 },
      { slot: 102, id: table.special.ticketDown, count: 4 },
      { slot: 1, id: row.item, count: 99 },
    ],
  });
  assert.equal(h.m.handle(h.ws, C_VIEW, byte(0)), true);
  const s = h.last(S_STATE);
  assert.equal(s.b.length, 22);
  assert.equal(s.b[0], 0); // grade
  assert.equal(s.b.readInt32BE(1), 0); // lucky
  assert.equal(s.b[5], 0); // flags: nothing yet, not even canAura
  assert.equal(s.b.readInt32BE(6), 7); // have: worn slot 1 does not count, only the bag (>= 100)
  assert.equal(s.b.readInt32BE(10), 100000); // zhenqi
  assert.equal(s.b.readInt32BE(14), 3); // ticketUp
  assert.equal(s.b.readInt32BE(18), 4); // ticketDown
});

test("sizes are exact and a wrong-length body throws", () => {
  assert.deepEqual(sizes, { [C_VIEW]: 1, [C_LEARN]: 1, [C_HIDDEN]: 0, [C_AURA]: 1 });
  const h = harness();
  assert.throws(() => h.m.handle(h.ws, C_VIEW, empty), /dugu packet length/);
  assert.throws(() => h.m.handle(h.ws, C_HIDDEN, byte(0)), /dugu packet length/);
  assert.equal(h.m.handle(h.ws, 999, empty), false);
});

test("C763 spends the row's item and chân khí and raises the grade", () => {
  const row = create.rows[0];
  const h = harness({ slots: [{ slot: 100, id: row.item, count: 10 }], rolls: [0] });
  h.m.handle(h.ws, C_LEARN, byte(1));
  const r = h.last(S_RESULT);
  assert.equal(r.b.length, 11);
  assert.deepEqual([r.b[0], r.b[1], r.b[2]], [3, 1, 1]); // manual dugu, op learn, OK
  assert.equal(h.d.grade, 1);
  assert.equal(h.d.lucky, 0);
  assert.equal(h.count(row.item), 10 - row.itemCount);
  assert.equal(h.role.zhenqi.now, 100000 - row.zhenqi);
  assert.equal(h.saves(), 1);
  assert.equal(h.qi(), 1);
  assert.equal(h.changes(), 1);
});

test("a failed attempt keeps the grade and reports the blessing it granted", () => {
  const row = create.rows[0];
  const h = harness({ slots: [{ slot: 100, id: row.item, count: 10 }], rolls: [0.9999] });
  h.m.handle(h.ws, C_LEARN, byte(1));
  const r = h.last(S_RESULT);
  assert.equal(r.b[2], 0); // Fail
  assert.equal(r.b.readInt32BE(3), 100); // props.dckBlessLucky step
  assert.equal(h.d.grade, 0);
  assert.equal(h.d.lucky, 100);
  assert.equal(h.count(row.item), 10 - row.itemCount); // the cost is spent either way
});

test("a full blessing bar is a guaranteed lĩnh ngộ and the bar resets", () => {
  const row = create.rows[0];
  const h = harness({
    slots: [{ slot: 100, id: row.item, count: 10 }],
    lucky: row.luckyMax,
    rolls: [0.9999999],
  });
  h.m.handle(h.ws, C_LEARN, byte(1));
  assert.equal(h.last(S_RESULT).b[2], 1);
  assert.equal(h.d.grade, 1);
  assert.equal(h.d.lucky, 0);
});

test("learning refuses skipping, finishing twice, a low level and missing costs", () => {
  const row = create.rows[0];
  const skip = harness({ slots: [{ slot: 100, id: row.item, count: 10 }] });
  skip.m.handle(skip.ws, C_LEARN, byte(3));
  assert.equal(skip.last(S_RESULT).b[2], 2);
  assert.match(skip.text(), /vượt cấp/);
  assert.equal(skip.d.grade, 0);

  const done = harness({ grade: 9 });
  done.m.handle(done.ws, C_LEARN, byte(10));
  assert.equal(done.last(S_RESULT).b[2], 2);

  const low = harness({ level: 61, slots: [{ slot: 100, id: row.item, count: 10 }] });
  low.m.handle(low.ws, C_LEARN, byte(1));
  assert.equal(low.last(S_RESULT).b[2], 2);
  assert.match(low.text(), /cấp 62/);

  const poor = harness({ slots: [{ slot: 100, id: row.item, count: 1 }] });
  poor.m.handle(poor.ws, C_LEARN, byte(1));
  assert.equal(poor.last(S_RESULT).b[2], 2);
  assert.equal(poor.count(row.item), 1);
  assert.equal(poor.role.zhenqi.now, 100000);

  const dry = harness({ slots: [{ slot: 100, id: row.item, count: 10 }] });
  dry.role.zhenqi.now = 1;
  dry.m.handle(dry.ws, C_LEARN, byte(1));
  assert.match(dry.text(), /chân khí/);
  assert.equal(dry.count(row.item), 10);
});

test("C764 needs the ninth chiêu and both tickets, then rolls the 999 points", () => {
  const tickets = (n) => [
    { slot: 100, id: table.special.ticketUp, count: n },
    { slot: 101, id: table.special.ticketDown, count: n },
  ];
  const early = harness({ grade: 8, slots: tickets(1000) });
  early.m.handle(early.ws, C_HIDDEN, empty);
  assert.equal(early.d.hidden, false);
  assert.match(early.text(), /chín thức/);
  assert.equal(early.count(table.special.ticketUp), 1000);

  const short = harness({ grade: 9, slots: tickets(999) });
  short.m.handle(short.ws, C_HIDDEN, empty);
  assert.equal(short.d.hidden, false);
  assert.match(short.text(), /Độc Cô Cửu Kiếm/);

  const ok = harness({ grade: 9, slots: tickets(1000), rolls: [] });
  ok.m.handle(ok.ws, C_HIDDEN, empty);
  assert.equal(ok.d.hidden, true);
  assert.equal(
    ok.d.hiddenPoints.reduce((a, b) => a + b, 0),
    table.props.duguHiddenPoints,
  );
  assert.equal(ok.count(table.special.ticketUp), 0);
  assert.equal(ok.count(table.special.ticketDown), 0);
  const s = ok.last(S_STATE);
  assert.equal(s.b[5], 1 | 4); // hidden + canAura
  // A second activation is refused.
  ok.m.handle(ok.ws, C_HIDDEN, empty);
  assert.match(ok.text(), /đã kích hoạt/);
});

test("C765 toggles the outward aura only once all nine chiêu are learned", () => {
  const blocked = harness({ grade: 5 });
  blocked.m.handle(blocked.ws, C_AURA, byte(1));
  assert.equal(blocked.d.aura, false);

  const h = harness({ grade: 9 });
  h.m.handle(h.ws, C_AURA, byte(1));
  assert.equal(h.d.aura, true);
  assert.equal(h.last(S_STATE).b[5], 2 | 4);
  h.m.handle(h.ws, C_AURA, byte(0));
  assert.equal(h.d.aura, false);
  assert.equal(h.last(S_STATE).b[5], 4);
});

test("add() sums only the learned rows, in the meridian vector order", () => {
  const r = { level: 70 };
  assert.deepEqual(create.add(r), [0, 0, 0, 0, 0, 0, 0]);
  r.dugu.grade = 2;
  const two = create.rows.slice(0, 2);
  assert.deepEqual(create.add(r), [
    two.reduce((n, v) => n + v.attack, 0),
    two.reduce((n, v) => n + v.defence, 0),
    0,
    0,
    two.reduce((n, v) => n + v.hp, 0),
    two.reduce((n, v) => n + v.mp, 0),
    two.reduce((n, v) => n + v.sp, 0),
  ]);
  // Hidden points convert like rolled character points.
  r.dugu.grade = 0;
  r.dugu.hidden = true;
  r.dugu.hiddenPoints = [10, 20, 30, 40];
  assert.deepEqual(create.add(r), [20, 40, 30, 60, 320, 160, 40]);
});

test("init() is idempotent and tolerates a stale role without hiddenPoints", () => {
  const r = { dugu: { grade: 4, lucky: 12, hidden: true, aura: true } };
  const d = create.init(r);
  assert.deepEqual(d.hiddenPoints, [0, 0, 0, 0]);
  assert.equal(create.init(r), d);
  assert.deepEqual(r.zhenqi, { now: 1000, max: 1000000 });
});

test("login sends the state, and S774 carries the inspect layout", () => {
  const h = harness({ grade: 9 });
  h.m.login(h.ws);
  assert.ok(h.last(S_STATE));
  h.m.look(h.ws, h.role);
  const l = h.last(S_LOOK);
  assert.equal(l.b[0], 3);
  assert.equal(l.b.readInt32BE(1), 7);
  assert.equal(l.b.readUInt16BE(5), Buffer.from("Lệnh Hồ").length);
  const tail = 5 + 2 + Buffer.from("Lệnh Hồ").length;
  assert.equal(l.b[tail], 9); // grade
  assert.equal(l.b[tail + 1], 4); // flags
  assert.equal(l.b.length, tail + 2 + 4 + 16);
});

test("a socket that has not finished login is answered with nothing", () => {
  const h = harness();
  h.ws.ready = false;
  assert.equal(h.m.handle(h.ws, C_VIEW, byte(0)), true);
  assert.equal(h.packets.length, 0);
});
