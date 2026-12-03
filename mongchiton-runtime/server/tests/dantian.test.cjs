const { test } = require("node:test"),
  assert = require("node:assert/strict");
const create = require("../src/gameplay/dantian.cjs");
const { Writer } = require("../src/network/codec.cjs");
const cfg = require("../data/dantian.json");
const definitions = require("../data/skills.json");
const { C_OPEN, C_ACT, S_CONFIG, S_STATE, S_RESULT, ACT, STATUS, SYSTEM, sizes } =
  create.packets;

const PILL = cfg.itemPill,
  MAT = cfg.levels[0].itemId;

// Mirror of the client's readers (chunk-R36NKMCD `q` and `j`) so the test fails if the wire layout
// drifts, not just the numbers.
class Reader {
  constructor(b) {
    this.b = b;
    this.o = 0;
  }
  u8() {
    return this.b.readUInt8(this.o++);
  }
  u16() {
    const v = this.b.readUInt16BE(this.o);
    this.o += 2;
    return v;
  }
  u32() {
    const v = this.b.readUInt32BE(this.o);
    this.o += 4;
    return v;
  }
  i32() {
    const v = this.b.readInt32BE(this.o);
    this.o += 4;
    return v;
  }
  str() {
    const n = this.u16(),
      s = this.b.subarray(this.o, this.o + n).toString();
    this.o += n;
    return s;
  }
  list() {
    const n = this.u8(),
      out = [];
    for (let i = 0; i < n; i++) out.push(this.i32());
    return out;
  }
  items() {
    const n = this.u8(),
      out = [];
    for (let i = 0; i < n; i++)
      out.push({ id: this.i32(), name: this.str(), icon: this.i32() });
    return out;
  }
}

function readConfig(b) {
  const r = new Reader(b),
    system = r.u8(),
    version = r.u32(),
    top = r.u8(),
    levels = [];
  for (let i = 0; i < top; i++)
    levels.push({
      id: r.u8(),
      name: r.str(),
      maxSkill: r.u8(),
      atk: r.i32(),
      def: r.i32(),
      crit: r.i32(),
      dodge: r.i32(),
      hp: r.i32(),
      school: r.u8(),
      gangster: r.u8(),
      others: r.u8(),
      itemName: r.str(),
      itemId: r.i32(),
      itemCount: r.i32(),
      rate: r.u16(),
      luckyMin: r.i32(),
      luckyMax: r.i32(),
      schoolSkills: r.list(),
      gangsterSkills: r.list(),
      otherSkills: r.list(),
    });
  const skills = [],
    n = r.u8();
  for (let i = 0; i < n; i++)
    skills.push({
      id: r.i32(),
      name: r.str(),
      desc: r.str(),
      icon: r.i32(),
      iconBig: r.i32(),
      coolMs: r.i32(),
      useway: r.u8(),
      depParam: r.u8(),
      depValue: r.i32(),
    });
  const out = {
    system,
    version,
    top,
    levels,
    skills,
    itemPill: r.i32(),
    itemAdvanced: r.i32(),
    items: r.items(),
  };
  assert.equal(r.o, b.length, "config reader consumed the whole body");
  return out;
}

function readState(b) {
  const r = new Reader(b),
    out = {
      open: r.u8() !== 0,
      unlocked: r.u8() !== 0,
      level: r.u8(),
      lucky: r.i32(),
      learned: r.u8(),
      party: 0,
      spouseParty: 0,
      wife: 0,
    };
  if (b.length - r.o >= 3) {
    out.party = r.u8();
    out.spouseParty = r.u8();
    out.wife = r.u8();
  }
  return out;
}

const act = (op, value = 0) => new Writer().u8(op).i32(value).bytes();
const open = (system) => new Writer().u8(system).u32(0).bytes();

function harness(opts = {}) {
  const { level = 0, lucky = 0, learnedMask = 0, slots = [], rolls = [], charLevel = 70, clock = [0], ...rest } = opts;
  const packets = [];
  let saves = 0,
    changes = 0;
  const taught = [];
  const role = {
    id: 3,
    name: "Quách Tĩnh",
    level: charLevel,
    party: 2,
    inventory: { pages: 1, slots: slots.map((s) => ({ ...s })) },
    dantian: { level, lucky, learned: learnedMask, nextActionAt: 0 },
  };
  const ws = { ready: true, role };
  let i = 0;
  const m = create({
    send: (_ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => saves++,
    onChange: () => changes++,
    learnSkill: (_ws, id) => taught.push(id),
    random: () => (i < rolls.length ? rolls[i++] : 0.999999),
    now: () => clock[0],
    ...rest,
  });
  return {
    m,
    ws,
    role,
    d: role.dantian,
    packets,
    taught,
    clock,
    saves: () => saves,
    changes: () => changes,
    last: (id) => packets.filter((p) => p.id === id).at(-1),
    state: () => readState(packets.filter((p) => p.id === S_STATE).at(-1).b),
    result: () => {
      const b = packets.filter((p) => p.id === S_RESULT).at(-1).b;
      return { system: b[0], act: b[1], status: b[2], a: b.readInt32BE(3), b: b.readInt32BE(7) };
    },
    text: () => {
      const p = packets.filter((p) => p.id === 112).at(-1);
      return p ? p.b.subarray(3).toString() : "";
    },
    count: (id) =>
      role.inventory.slots.filter((it) => it.id === id).reduce((n, it) => n + it.count, 0),
  };
}

test("captured constants survive into the config: eight Bát Quái levels and top = 8", () => {
  const h = harness();
  h.m.handle(h.ws, C_OPEN, open(SYSTEM));
  const c = readConfig(h.last(S_CONFIG).b);
  assert.equal(c.system, SYSTEM);
  assert.equal(c.top, 8);
  assert.deepEqual(
    c.levels.map((l) => l.name),
    [
      "Cấp 1 [Càn]",
      "Cấp 2 [Đoài]",
      "Cấp 3 [Ly]",
      "Cấp 4 [Chấn]",
      "Cấp 5 [Tốn]",
      "Cấp 6 [Khảm]",
      "Cấp 7 [Cấn]",
      "Cấp 8 [Khôn]",
    ],
  );
  assert.deepEqual(c.levels.map((l) => l.id), [1, 2, 3, 4, 5, 6, 7, 8]);
  // "Cấp cao nhất ... có thể học 8 loại võ học Đan Điền khác nhau": level N exposes N skills.
  assert.deepEqual(c.levels.map((l) => l.maxSkill), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(c.itemPill, 1307);
});

test("the eight learnable võ học are skills.json tab 9, carried through verbatim", () => {
  const h = harness();
  h.m.handle(h.ws, C_OPEN, open(SYSTEM));
  const c = readConfig(h.last(S_CONFIG).b);
  assert.deepEqual(
    c.skills.map((s) => s.id),
    [58001, 58002, 58003, 58004, 58005, 58006, 58007, 58008],
  );
  for (const s of c.skills) {
    const d = definitions.find((x) => x.id === s.id);
    assert.equal(d.tab, 9);
    assert.equal(s.name, d.name);
    assert.equal(s.desc, d.desc);
    assert.equal(s.icon, d.icon);
    assert.equal(s.iconBig, d.iconBig);
    assert.equal(s.coolMs, d.cdOwn || 0);
    assert.equal(s.useway, d.mode === 2 ? 2 : 1);
    assert.equal(s.depParam, d.depParam);
    assert.equal(s.depValue, d.depValue);
  }
});

test("the three võ học groups follow the client's own tab mapping", () => {
  const h = harness();
  h.m.handle(h.ws, C_OPEN, open(SYSTEM));
  const row = readConfig(h.last(S_CONFIG).b).levels[0];
  const ids = (...tabs) => definitions.filter((s) => tabs.includes(s.tab)).map((s) => s.id);
  assert.deepEqual(row.schoolSkills, ids(1));
  assert.deepEqual(row.gangsterSkills, ids(2));
  assert.deepEqual(row.otherSkills, ids(3, 4, 5));
  assert.ok(row.schoolSkills.length > 0 && row.gangsterSkills.length > 0);
  // Đan Điền's own võ học (tab 9) are never in the three lists.
  for (const list of [row.schoolSkills, row.gangsterSkills, row.otherSkills])
    assert.equal(list.filter((id) => id >= 58001 && id <= 58008).length, 0);
});

test("the panel opens without any quest: open and unlocked are always 1", () => {
  const h = harness({ level: 0 });
  h.m.handle(h.ws, C_OPEN, open(SYSTEM));
  const s = h.state();
  assert.equal(s.open, true);
  assert.equal(s.unlocked, true);
  assert.equal(s.level, 0);
  assert.equal(s.party, 0); // swirls hidden until the first level
});

test("C 740 for another system is not consumed, C 742 with a bad length throws", () => {
  const h = harness();
  assert.equal(h.m.handle(h.ws, C_OPEN, open(1)), false);
  assert.equal(h.m.handle(h.ws, 999, Buffer.alloc(0)), false);
  assert.throws(() => h.m.handle(h.ws, C_OPEN, Buffer.alloc(4)), /dantian open length/);
  assert.throws(() => h.m.handle(h.ws, C_ACT, Buffer.alloc(4)), /dantian action length/);
  assert.deepEqual(sizes, { [C_OPEN]: 5, [C_ACT]: 5 });
});

test("upgrade spends the material, raises the level and shows the qi swirl", () => {
  const h = harness({ slots: [{ slot: 100, id: MAT, count: 50 }], rolls: [0] });
  assert.equal(h.m.handle(h.ws, C_ACT, act(ACT.Upgrade)), true);
  assert.equal(h.d.level, 1);
  assert.equal(h.d.lucky, 0);
  assert.equal(h.count(MAT), 50 - cfg.levels[0].itemCount);
  assert.deepEqual(h.result(), { system: SYSTEM, act: ACT.Upgrade, status: STATUS.OK, a: 1, b: 0 });
  assert.equal(h.state().party, h.role.party);
  assert.equal(h.saves(), 1);
  assert.equal(h.changes(), 1);
});

test("a failed upgrade still spends the material and banks chúc phúc", () => {
  const h = harness({ slots: [{ slot: 100, id: MAT, count: 50 }], rolls: [0.99] });
  h.m.handle(h.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(h.d.level, 0);
  assert.equal(h.d.lucky, cfg.luckyPerFail);
  assert.equal(h.count(MAT), 50 - cfg.levels[0].itemCount);
  assert.equal(h.result().status, STATUS.Fail);
});

test("a full chúc phúc bar guarantees the upgrade even on the worst roll", () => {
  const h = harness({
    lucky: cfg.levels[0].luckyMax,
    slots: [{ slot: 100, id: MAT, count: 50 }],
    rolls: [0.9999999],
  });
  h.m.handle(h.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(h.d.level, 1);
  assert.equal(h.d.lucky, 0);
});

test("chúc phúc lifts the success rate between the floor and a certainty", () => {
  const row = cfg.levels[0],
    half = Math.floor(row.luckyMax / 2);
  const chance = row.rate + Math.floor((half * (10000 - row.rate)) / row.luckyMax);
  assert.ok(chance > row.rate && chance < 10000);
  // A roll just under the lifted rate but above the base rate only succeeds thanks to the blessing.
  const roll = (row.rate + chance) / 2 / 10000;
  const banked = harness({ lucky: half, slots: [{ slot: 100, id: MAT, count: 50 }], rolls: [roll] });
  banked.m.handle(banked.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(banked.d.level, 1);
  const bare = harness({ slots: [{ slot: 100, id: MAT, count: 50 }], rolls: [roll] });
  bare.m.handle(bare.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(bare.d.level, 0);
});

test("costs rise and rates fall across the eight levels", () => {
  for (let i = 1; i < cfg.levels.length; i++) {
    assert.ok(cfg.levels[i].itemCount > cfg.levels[i - 1].itemCount, "cost rises at " + i);
    assert.ok(cfg.levels[i].rate < cfg.levels[i - 1].rate, "rate falls at " + i);
    assert.ok(cfg.levels[i].luckyMax > cfg.levels[i - 1].luckyMax, "luckyMax rises at " + i);
    assert.ok(cfg.levels[i].atk > cfg.levels[i - 1].atk, "atk rises at " + i);
  }
});

test("upgrade is refused without materials, past the top, and below the level gate", () => {
  const broke = harness();
  broke.m.handle(broke.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(broke.result().status, STATUS.Refused);
  assert.match(broke.text(), /Không đủ Bích Linh Đơn/);
  assert.equal(broke.d.level, 0);

  const maxed = harness({ level: cfg.top, slots: [{ slot: 100, id: MAT, count: 9999 }] });
  maxed.m.handle(maxed.ws, C_ACT, act(ACT.Upgrade));
  assert.match(maxed.text(), /cấp cao nhất/);
  assert.equal(maxed.count(MAT), 9999);

  const young = harness({ charLevel: 10, slots: [{ slot: 100, id: MAT, count: 9999 }] });
  young.m.handle(young.ws, C_ACT, act(ACT.Upgrade));
  assert.match(young.text(), new RegExp("cấp " + cfg.minLevel));
  assert.equal(young.count(MAT), 9999);
});

test("a second action inside the 500 ms window is refused", () => {
  const clock = [1000];
  const h = harness({ clock, slots: [{ slot: 100, id: MAT, count: 999 }], rolls: [0, 0] });
  h.m.handle(h.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(h.d.level, 1);
  h.m.handle(h.ws, C_ACT, act(ACT.Upgrade));
  assert.match(h.text(), /Đợi thao tác/);
  assert.equal(h.d.level, 1);
  clock[0] += 500;
  h.m.handle(h.ws, C_ACT, act(ACT.Upgrade));
  assert.equal(h.d.level, 2);
});

test("learning one võ học costs a pill, sets its bit and grants the skill", () => {
  const h = harness({ level: 3, slots: [{ slot: 100, id: PILL, count: 2 }] });
  assert.equal(h.m.handle(h.ws, C_ACT, act(ACT.Learn, 58003)), true);
  assert.equal(h.d.learned, 0b100);
  assert.deepEqual(h.taught, [58003]);
  assert.equal(h.count(PILL), 1);
  assert.deepEqual(h.result(), { system: SYSTEM, act: ACT.Learn, status: STATUS.OK, a: 58003, b: 0 });
  assert.equal(h.state().learned, 0b100);
});

test("learning is refused above the current Đan Điền level, twice over, or unknown", () => {
  const tooHigh = harness({ level: 2, slots: [{ slot: 100, id: PILL, count: 2 }] });
  tooHigh.m.handle(tooHigh.ws, C_ACT, act(ACT.Learn, 58005));
  assert.match(tooHigh.text(), /Đan Điền cấp 5/);
  assert.equal(tooHigh.count(PILL), 2);

  const again = harness({ level: 8, learnedMask: 1, slots: [{ slot: 100, id: PILL, count: 2 }] });
  again.m.handle(again.ws, C_ACT, act(ACT.Learn, 58001));
  assert.match(again.text(), /Đã học/);
  assert.equal(again.count(PILL), 2);

  const bogus = harness({ level: 8, slots: [{ slot: 100, id: PILL, count: 2 }] });
  bogus.m.handle(bogus.ws, C_ACT, act(ACT.Learn, 52001));
  assert.match(bogus.text(), /không hợp lệ/);

  const noPill = harness({ level: 8 });
  noPill.m.handle(noPill.ws, C_ACT, act(ACT.Learn, 58001));
  assert.match(noPill.text(), /Đan Điền Võ Học Đơn/);
  assert.equal(noPill.d.learned, 0);
  assert.deepEqual(noPill.taught, []);

  const young = harness({ level: 8, charLevel: 60, slots: [{ slot: 100, id: PILL, count: 2 }] });
  young.m.handle(young.ws, C_ACT, act(ACT.Learn, 58001));
  assert.match(young.text(), /cấp 65/);
});

test("Book is refused and Panel only re-sends the state", () => {
  const h = harness({ level: 2 });
  h.m.handle(h.ws, C_ACT, act(ACT.Book, 58001));
  assert.equal(h.result().status, STATUS.Refused);
  const before = h.packets.length;
  assert.equal(h.m.handle(h.ws, C_ACT, act(ACT.Panel)), true);
  assert.equal(h.packets.length, before + 1);
  // 8 bytes of head + the 3-byte qi-swirl tail the reader only takes when `left >= 3`.
  assert.equal(h.last(S_STATE).b.length, 11);
});

test("add() sums the levels reached into the atk/def/crit/dodge/hp slots only", () => {
  assert.deepEqual(create.add({ dantian: { level: 0 } }), Array(7).fill(0));
  const three = create.add({ dantian: { level: 3 } }),
    rows = cfg.levels.slice(0, 3);
  assert.deepEqual(three, [
    rows.reduce((n, r) => n + r.atk, 0),
    rows.reduce((n, r) => n + r.def, 0),
    rows.reduce((n, r) => n + r.crit, 0),
    rows.reduce((n, r) => n + r.dodge, 0),
    rows.reduce((n, r) => n + r.hp, 0),
    0,
    0,
  ]);
  assert.ok(create.add({ dantian: { level: 8 } })[0] > three[0]);
});

test("tiers() is the cumulative +N tầng bonus and is never part of add()", () => {
  assert.deepEqual(create.tiers({ dantian: { level: 0 } }), { school: 0, gangster: 0, others: 0 });
  const top = create.tiers({ dantian: { level: cfg.top } });
  assert.equal(top.school, cfg.levels.reduce((n, r) => n + r.school, 0));
  assert.equal(top.gangster, cfg.levels.reduce((n, r) => n + r.gangster, 0));
  assert.equal(top.others, cfg.levels.reduce((n, r) => n + r.others, 0));
  assert.ok(top.school > 0);
});

test("init clamps a corrupt or hand-edited role", () => {
  const r = { dantian: { level: 99, lucky: -5, learned: 0xffff } };
  create.init(r);
  assert.equal(r.dantian.level, cfg.top);
  assert.equal(r.dantian.lucky, 0);
  assert.equal(r.dantian.learned, (1 << cfg.top) - 1);
  const fresh = {};
  assert.deepEqual(create.init(fresh), { level: 0, lucky: 0, learned: 0, nextActionAt: 0 });
});

test("login pushes the state so the tab is populated before it is opened", () => {
  const h = harness({ level: 4, lucky: 7 });
  h.m.login(h.ws);
  assert.deepEqual(h.state(), {
    open: true,
    unlocked: true,
    level: 4,
    lucky: 7,
    learned: 0,
    party: 2,
    spouseParty: 0,
    wife: 0,
  });
});
