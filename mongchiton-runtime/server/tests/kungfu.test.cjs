// Dịch Cân Kinh (dck.cjs) and Giáng Long Thập Bát Chưởng (gl18.cjs): the two Công pháp tabs next
// to Độc Cô (dugu.test.cjs). Wire layouts are checked with readers that mirror the client's own
// (chunk-TT4VHDC7 `mt` DckState, `xt` Gl18State, `yt` Result, `vt` Look).
const { test } = require("node:test"),
  assert = require("node:assert/strict");
const createDck = require("../src/gameplay/dck.cjs");
const createGl18 = require("../src/gameplay/gl18.cjs");
const { Writer, validate } = require("../src/network/codec.cjs");
const { level } = require("../src/combat/skill-stats.cjs");
const { itemDefinitions } = require("../src/gameplay/inventory.cjs");
const table = require("../../resolved-data/client-data/kungfu.json");
const local = require("../data/kungfu-rules.json");
const { World } = require("../src/world/world.cjs");

class Reader {
  constructor(b) { this.b = b; this.o = 0; }
  u8() { return this.b[this.o++]; }
  i32() { const v = this.b.readInt32BE(this.o); this.o += 4; return v; }
  str() { const n = this.b.readUInt16BE(this.o); const s = this.b.toString("utf8", this.o + 2, this.o + 2 + n); this.o += 2 + n; return s; }
  get done() { return this.o === this.b.length; }
}
// chunk-TT4VHDC7, verbatim in shape.
function mt(p) {
  const r = p.u8(), s = p.i32(), u = p.i32(), x = p.u8();
  return { grade: r, lucky: s, jiyuan: u, bless: (x & 1) !== 0, hoatHuyet: (x & 2) !== 0, hoatHuyetSeconds: p.i32(), have: p.i32() };
}
function xt(p) {
  const u = p.u8(), x = p.i32(), C = p.u8(), E = p.i32(), U = [];
  for (let i = 0; i < 4; i++) U.push(p.i32());
  return { grade: u, lucky: x, unlock: C, mainSkill: E, mix: U, ready: p.u8() === 1, have: p.i32() };
}
const yt = (p) => ({ manual: p.u8(), op: p.u8(), status: p.u8(), lucky: p.i32(), jiyuan: p.i32() });
function vt(p) {
  const r = { manual: p.u8(), roleId: p.i32(), name: p.str(), grade: p.u8(), flags: p.u8(), mainSkill: p.i32(), mix: [] };
  for (let s = 0; s < 4; s++) r.mix.push(p.i32());
  return r;
}
const read = (packet, reader) => {
  const p = new Reader(packet.b), v = reader(p);
  assert.ok(p.done, "reader consumed the whole body");
  return v;
};

function harness(create, opts = {}) {
  const { slots = [], level: lv = 80, rolls = [], copper = 10_000_000, known = {}, ...role } = opts;
  const packets = [];
  let saves = 0, changes = 0, skills = 0, i = 0;
  const r = { id: 9, name: "Kiều Phong", level: lv, copper, known, inventory: { pages: 1, slots }, ...role };
  const ws = { ready: true, role: r };
  const m = create({
    send: (_ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => saves++,
    onChange: () => changes++,
    onSkills: () => skills++,
    random: () => (i < rolls.length ? rolls[i++] : 0.999999),
  });
  return {
    m, ws, r, packets,
    saves: () => saves, changes: () => changes, skills: () => skills,
    last: (id) => packets.filter((p) => p.id === id).at(-1),
    text: () => { const p = packets.filter((p) => p.id === 112).at(-1); return p ? p.b.subarray(3).toString() : ""; },
    count: (id) => r.inventory.slots.filter((it) => it.id === id).reduce((n, it) => n + it.count, 0),
  };
}
const u8 = (...v) => Buffer.from(v);
const mixBody = (slot, skill) => { const b = Buffer.alloc(5); b[0] = slot; b.writeInt32BE(skill, 1); return b; };

// ---------- tables ----------

test("rows, props and local rules: what the modules read", () => {
  assert.deepEqual(createDck.rows.map((v) => v.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(createGl18.rows.length, 19);
  assert.equal(createGl18.TOP, 18);
  assert.deepEqual(createGl18.rows.map((v) => v.grade), [...Array(19).keys()]);
  // props.dckHoatHuyetSeconds covers thức 6..12, as skill 90001's text lists.
  assert.equal(createDck.HOAT_HUYET_FROM, 6);
  assert.equal(table.props.dckRequiredLevel, 61);
  assert.equal(table.props.gl18RequiredLevel, 70);
  assert.equal(local.dck.blessItem, 1317);
  for (const v of createDck.rows) for (const k of ["item", "itemCount", "luckyMax", "rateShow"]) assert.ok(v[k] > 0, v.id + k);
  for (const v of createGl18.rows.slice(0, -1)) for (const k of ["item", "itemCount", "luckyMax", "rateShow", "copper", "show"]) assert.ok(v[k] > 0, v.grade + k);
});

test("every kungfu.json item and every learning material sits in the item catalog under its client name", () => {
  const ids = new Set([...table.items.map((it) => it.id), ...table.dichCanKinh.map((v) => v.item), ...table.gl18.map((v) => v.item), ...table.dugu.map((v) => v.item)]);
  for (const id of ids) {
    const d = itemDefinitions.find((x) => x.id === id);
    assert.ok(d, "catalog has " + id);
    const named = table.items.find((x) => x.id === id);
    if (named) assert.equal(d.name, named.name);
    // A usable material, never worn equipment (the publisher layer may give it a finer kind than 1).
    assert.notEqual(d.kind, 2, id + " is usable, not equipment");
    assert.ok(d.stack >= 99, id + " stacks");
  }
  assert.equal(itemDefinitions.find((x) => x.id === 9408).name, "Dịch Cân Đơn");
  assert.equal(itemDefinitions.find((x) => x.id === 2042).name, "Bí Kíp Giáng Long");
  assert.equal(itemDefinitions.find((x) => x.id === 1317).name, "Chúc Phúc Đơn-Dịch Cân");
});

test("codec.validate knows the fixed inbound sizes of 760/761/766/767/768 and the GM 775", () => {
  const ok = { 760: 1, 761: 2, 766: 1, 767: 1, 768: 5, 775: 2 };
  for (const [id, n] of Object.entries(ok)) {
    assert.doesNotThrow(() => validate(+id, Buffer.alloc(n)));
    assert.throws(() => validate(+id, Buffer.alloc(n + 1)), /packet length/);
  }
});

// ---------- Dịch Cân Kinh ----------

test("S770 DckState is 18 bytes and reads back through the client's `mt`", () => {
  const h = harness(createDck, {
    dck: { grade: 7, lucky: 40, jiyuan: 300, bless: true },
    slots: [{ slot: 100, id: 9408, count: 5 }, { slot: 130, id: 9408, count: 2 }, { slot: 1, id: 9408, count: 50 }],
  });
  h.m.handle(h.ws, 760, u8(0));
  const p = h.last(770);
  assert.equal(p.b.length, 18);
  assert.deepEqual(read(p, mt), { grade: 7, lucky: 40, jiyuan: 300, bless: true, hoatHuyet: true, hoatHuyetSeconds: 2, have: 7 });
});

test("C761 learn: spends Dịch Cân Đơn, adds cơ duyên, raises the thức and grants the heal skills", () => {
  const h = harness(createDck, { slots: [{ slot: 100, id: 9408, count: 3 }], rolls: [0] });
  h.m.handle(h.ws, 761, u8(1, 0));
  const res = read(h.last(773), yt);
  assert.deepEqual(res, { manual: 2, op: 1, status: 1, lucky: 0, jiyuan: local.dck.jiyuanPerAttempt });
  assert.equal(h.r.dck.grade, 1);
  assert.equal(h.r.dck.jiyuan, 100);
  assert.equal(h.count(9408), 2);
  assert.ok(h.r.known[52006] && h.r.known[52007], "Cách Không Độ Khí and Từ Hàng Phổ Độ granted");
  assert.equal(h.skills(), 1);
  assert.equal(h.changes(), 1);
  assert.equal(read(h.last(770), mt).grade, 1);
});

test("a failed Dịch Cân attempt adds chúc phúc (capped by luckyMax) and cơ duyên; a full bar is a sure success", () => {
  const h = harness(createDck, { slots: [{ slot: 100, id: 9408, count: 10 }], dck: { grade: 1, lucky: 0, jiyuan: 0, bless: false } });
  h.m.handle(h.ws, 761, u8(2, 0));
  assert.deepEqual(read(h.last(773), yt), { manual: 2, op: 1, status: 0, lucky: 100, jiyuan: 100 });
  assert.equal(h.r.dck.grade, 1);
  assert.equal(h.count(9408), 9);
  // Row 2: luckyMax 400 → four failures fill it, the fifth try cannot fail.
  for (let i = 0; i < 3; i++) h.m.handle(h.ws, 761, u8(2, 0));
  assert.equal(h.r.dck.lucky, 400);
  h.m.handle(h.ws, 761, u8(2, 0));
  assert.equal(read(h.last(773), yt).status, 1);
  assert.equal(h.r.dck.grade, 2);
  assert.equal(h.r.dck.lucky, 0);
  assert.equal(h.r.dck.jiyuan, 500, "cơ duyên keeps across thức");
});

test("the direct path needs a full cơ duyên bar, spends no item, and empties both bars", () => {
  const max = table.props.dckJiyuanMax;
  const low = harness(createDck, { dck: { grade: 3, lucky: 10, jiyuan: max - 1, bless: false } });
  low.m.handle(low.ws, 761, u8(4, 1));
  assert.equal(read(low.last(773), yt).status, 2);
  assert.equal(low.r.dck.grade, 3);
  const h = harness(createDck, { dck: { grade: 3, lucky: 10, jiyuan: max, bless: true } });
  h.m.handle(h.ws, 761, u8(4, 1));
  assert.equal(read(h.last(773), yt).status, 1);
  assert.deepEqual(h.r.dck, { grade: 4, lucky: 0, jiyuan: 0, bless: false });
});

test("Dịch Cân Kinh refuses under level 61, past the next thức, without items, and after thức 12", () => {
  const low = harness(createDck, { level: 60, slots: [{ slot: 100, id: 9408, count: 3 }] });
  low.m.handle(low.ws, 761, u8(1, 0));
  assert.equal(read(low.last(773), yt).status, 2);
  assert.match(low.text(), /cấp 61/);
  assert.equal(low.count(9408), 3);
  const skip = harness(createDck, { slots: [{ slot: 100, id: 9408, count: 3 }] });
  skip.m.handle(skip.ws, 761, u8(2, 0));
  assert.equal(read(skip.last(773), yt).status, 2);
  assert.match(skip.text(), /vượt cấp/);
  const poor = harness(createDck, {});
  poor.m.handle(poor.ws, 761, u8(1, 0));
  assert.match(poor.text(), /Không đủ Dịch Cân Đơn/);
  const done = harness(createDck, { dck: { grade: 12, lucky: 0, jiyuan: 0, bless: false } });
  done.m.handle(done.ws, 761, u8(13, 0));
  assert.equal(read(done.last(773), yt).status, 2);
});

test("thức 6 grants Dịch Cân Hoạt Huyết and drives the 90001 stance; stats and heal-skill levels follow the row", () => {
  const h = harness(createDck, { slots: [{ slot: 100, id: 9408, count: 6 }], rolls: [0], dck: { grade: 5, lucky: 0, jiyuan: 0, bless: false } });
  h.m.handle(h.ws, 761, u8(6, 0));
  assert.ok(h.r.known[90001]);
  assert.equal(h.r.training.dichCanKinhStance, 6);
  assert.deepEqual(read(h.last(770), mt).hoatHuyetSeconds, 1);
  const row6 = table.dichCanKinh[5];
  assert.deepEqual(createDck.add(h.r), [row6.attack, row6.defence, 0, 0, row6.hp, row6.mp, row6.sp]);
  h.r.known[52006].level = 10;
  assert.equal(level(h.r, 52006), 10 + row6.skillCachKhong);
  assert.equal(level(h.r, 52007), 1 + row6.skillTuHang);
  assert.equal(createDck.skillBonus(h.r, 52001), 0);
  // Lowering the thức below 6 (admin) takes the skill and the stance back.
  createDck.set(h.r, { grade: 2 });
  assert.equal(h.r.known[90001], undefined);
  assert.equal(h.r.training.dichCanKinhStance, undefined);
});

test("opening a tab grants the skills a saved thức count gives", () => {
  const g = harness(createGl18, { gl18: { grade: 12, lucky: 0, mix: [0, 0, 0, 0] } });
  g.m.handle(g.ws, 766, u8(0));
  assert.deepEqual(g.r.known[88002], { level: 12, slot: 0 });
  assert.equal(g.skills(), 1);
  const d = harness(createDck, { dck: { grade: 8, lucky: 0, jiyuan: 0, bless: false } });
  d.m.handle(d.ws, 760, u8(0));
  assert.ok(d.r.known[90001] && d.r.known[52006] && d.r.known[52007]);
  assert.equal(d.r.training.dichCanKinhStance, 8);
  d.m.handle(d.ws, 760, u8(0));
  assert.equal(d.skills(), 1, "nothing new the second time");
});

test("a stance set before the tab existed becomes the thức count", () => {
  const r = { training: { dichCanKinhStance: 9 } };
  assert.equal(createDck.init(r).grade, 9);
});

test("Chúc Phúc Đơn-Dịch Cân adds props.dckBlessLucky to the next thức's bar and sets the bless flag", () => {
  const h = harness(createDck, { dck: { grade: 3, lucky: 750, jiyuan: 0, bless: false } });
  const item = { slot: 100, id: 1317, count: 2 };
  h.r.inventory.slots.push(item);
  assert.equal(h.m.use(h.ws, item), true);
  assert.equal(h.r.dck.lucky, 800, "row 4 luckyMax 800 caps the 100");
  assert.equal(item.count, 1);
  assert.equal(read(h.last(770), mt).bless, true);
  assert.equal(h.m.use(h.ws, item), true);
  assert.match(h.text(), /đã đầy/);
  assert.equal(item.count, 1);
  assert.equal(h.m.use(h.ws, { id: 9408, count: 1 }), false);
});

test("775 GM is swallowed: no answer, no change", () => {
  const h = harness(createDck, {});
  assert.equal(h.m.handle(h.ws, 775, u8(2, 12)), true);
  assert.equal(h.packets.length, 0);
  assert.equal(h.r.dck, undefined);
});

// ---------- Giáng Long Thập Bát Chưởng ----------

test("S772 Gl18State is 31 bytes and reads back through the client's `xt`", () => {
  const h = harness(createGl18, {
    gl18: { grade: 12, lucky: 5, mix: [53008, 52002, 0, 0] },
    slots: [{ slot: 101, id: 2042, count: 9 }],
  });
  h.m.handle(h.ws, 766, u8(0));
  const p = h.last(772);
  assert.equal(p.b.length, 31);
  assert.deepEqual(read(p, xt), { grade: 12, lucky: 5, unlock: 2, mainSkill: 88002, mix: [53008, 52002, 0, 0], ready: true, have: 9 });
});

test("C767 learn takes the row's `show`, spends copper and Bí Kíp Giáng Long, and refuses a skip", () => {
  const row = table.gl18[0];
  const skip = harness(createGl18, { slots: [{ slot: 100, id: 2042, count: 9 }] });
  skip.m.handle(skip.ws, 767, u8(2));
  assert.equal(read(skip.last(773), yt).status, 2);
  assert.equal(skip.text(), "Không thể lĩnh ngộ vượt cấp thức này");
  const h = harness(createGl18, { slots: [{ slot: 100, id: 2042, count: 9 }], rolls: [0] });
  h.m.handle(h.ws, 767, u8(row.show));
  assert.deepEqual(read(h.last(773), yt), { manual: 1, op: 1, status: 1, lucky: 0, jiyuan: 0 });
  assert.equal(h.r.gl18.grade, 1);
  assert.equal(h.count(2042), 9 - row.itemCount);
  assert.equal(h.r.copper, 10_000_000 - row.copper);
});

test("a failed Giáng Long attempt adds ceil(luckyMax × ratio) chúc phúc; level 70 gate; copper gate", () => {
  const row = table.gl18[0];
  const h = harness(createGl18, { slots: [{ slot: 100, id: 2042, count: 9 }] });
  h.m.handle(h.ws, 767, u8(1));
  const step = Math.ceil(row.luckyMax * local.gl18.luckyPerFailRatio);
  assert.deepEqual(read(h.last(773), yt), { manual: 1, op: 1, status: 0, lucky: step, jiyuan: 0 });
  assert.equal(h.r.gl18.lucky, step);
  const low = harness(createGl18, { level: 69, slots: [{ slot: 100, id: 2042, count: 9 }] });
  low.m.handle(low.ws, 767, u8(1));
  assert.equal(read(low.last(773), yt).status, 2);
  assert.match(low.text(), /cấp 70/);
  const poor = harness(createGl18, { copper: 10, slots: [{ slot: 100, id: 2042, count: 9 }] });
  poor.m.handle(poor.ws, 767, u8(1));
  assert.match(poor.text(), /Không đủ đồng/);
  assert.equal(poor.count(2042), 9);
});

test("the chưởng arrives at thức 6, moves to 88002 at 12 and 88003 at 18 keeping its slot, and slots open 1/2/3", () => {
  const h = harness(createGl18, { slots: [{ slot: 100, id: 2042, count: 999 }], rolls: Array(20).fill(0) });
  for (let g = 0; g < 5; g++) h.m.handle(h.ws, 767, u8(g + 1));
  assert.equal(h.r.known[88001], undefined);
  h.m.handle(h.ws, 767, u8(6));
  assert.deepEqual(h.r.known[88001], { level: 6, slot: 0 });
  assert.equal(read(h.last(772), xt).unlock, 1);
  h.r.known[88001].slot = 4;
  for (let g = 6; g < 12; g++) h.m.handle(h.ws, 767, u8(g + 1));
  assert.equal(h.r.known[88001], undefined);
  assert.deepEqual(h.r.known[88002], { level: 12, slot: 4 });
  assert.equal(read(h.last(772), xt).unlock, 2);
  for (let g = 12; g < 18; g++) h.m.handle(h.ws, 767, u8(createGl18.rows[g].show));
  assert.equal(h.r.gl18.grade, 18);
  assert.deepEqual(h.r.known[88003], { level: 18, slot: 4 });
  const s = read(h.last(772), xt);
  assert.equal(s.unlock, 3);
  assert.equal(s.mainSkill, 88003);
  h.m.handle(h.ws, 767, u8(18));
  assert.equal(read(h.last(773), yt).status, 2, "all 18 learned");
  // Stats are the row whose `show` is the learned count; skillGrade adds to every other skill.
  const top = table.gl18[17];
  assert.deepEqual(createGl18.add(h.r), [top.attack, top.defence, top.crit, top.dodge, top.hp, top.mp, top.sp]);
  h.r.known[53001] = { level: 3, slot: 0 };
  assert.equal(level(h.r, 53001), 3 + top.skillGrade);
  assert.equal(level(h.r, 88003), 18, "the chưởng itself is not raised");
});

test("Gl18Mix: open slots only, only special.mixSkills the character learned, 0 clears, a held skill moves", () => {
  const known = { 53008: { level: 5, slot: 0 }, 52002: { level: 5, slot: 0 }, 51013: { level: 9, slot: 0 } };
  const h = harness(createGl18, { known, gl18: { grade: 12, lucky: 0, mix: [0, 0, 0, 0] } });
  const mix = () => read(h.last(772), xt).mix;
  h.m.handle(h.ws, 768, mixBody(3, 53008));
  assert.match(h.text(), /chưa mở/);
  assert.deepEqual(mix(), [0, 0, 0, 0]);
  h.m.handle(h.ws, 768, mixBody(1, 51013));
  assert.match(h.text(), /không thể đưa vào tổ hợp/);
  h.m.handle(h.ws, 768, mixBody(1, 53010));
  assert.match(h.text(), /Chưa học/);
  h.m.handle(h.ws, 768, mixBody(1, 53008));
  h.m.handle(h.ws, 768, mixBody(2, 52002));
  assert.deepEqual(mix(), [53008, 52002, 0, 0]);
  // The page's drag swap: Mix(2, held-by-1) then Mix(1, old-of-2).
  h.m.handle(h.ws, 768, mixBody(2, 53008));
  h.m.handle(h.ws, 768, mixBody(1, 52002));
  assert.deepEqual(mix(), [52002, 53008, 0, 0]);
  h.m.handle(h.ws, 768, mixBody(1, 0));
  assert.deepEqual(mix(), [0, 53008, 0, 0]);
  assert.deepEqual(createGl18.mix(h.r, 88002), [53008]);
  assert.deepEqual(createGl18.mix(h.r, 88001), [], "only the held tier carries the tổ hợp");
  // Dropping below thức 12 closes slot 2 and clears it.
  createGl18.set(h.r, { grade: 8 });
  assert.deepEqual(h.r.gl18.mix, [0, 0, 0, 0]);
});

test("S774 Look reads back through `vt` for both tabs", () => {
  const g = harness(createGl18, {});
  g.m.look(g.ws, { id: 33, name: "Hồng Thất Công", gl18: { grade: 18, lucky: 0, mix: [53008, 53010, 53012, 0] } });
  assert.deepEqual(read(g.last(774), vt), { manual: 1, roleId: 33, name: "Hồng Thất Công", grade: 18, flags: 0, mainSkill: 88003, mix: [53008, 53010, 53012, 0] });
  const d = harness(createDck, {});
  d.m.look(d.ws, { id: 34, name: "Đạt Ma", dck: { grade: 6, lucky: 0, jiyuan: 0, bless: true } });
  assert.deepEqual(read(d.last(774), vt), { manual: 2, roleId: 34, name: "Đạt Ma", grade: 6, flags: 3, mainSkill: 0, mix: [0, 0, 0, 0] });
});

// ---------- in the game ----------

function game(role) {
  const packets = [];
  const world = new World({ enter: () => {}, leave: () => {} });
  const ws = { ready: true, role: { id: 100001, party: 1, head: 10, level: 100, scene: 20001, x: 90, y: 94, known: {}, ...role } };
  const g = require("../src/gameplay/gameplay.cjs")({
    send: (_p, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => {}, world, clients: new Set([ws]),
  });
  g.init(ws.role);
  ws.entity = { id: 100001, scene: 20001, x: 90, y: 94, peer: ws };
  world.add(ws.entity);
  g.dummy(ws);
  g.runtime.random = () => 0;
  return { g, ws, packets, dummy: world.instance(20001).entities.get(500001) };
}

test("all three tabs show in the character sheet (S380) and the panel packets go through gameplay", () => {
  const s = game({});
  try {
    s.g.sheet(s.ws);
    const before = s.packets.filter((p) => p.id === 380).at(-1).b;
    const atk = (b) => b.readInt32BE(2 + 8 + 8 + 4 + 4 + 4 + 4);
    const hp = (b) => b.readInt32BE(2 + 8 + 8 + 4);
    s.ws.role.dck.grade = 12;
    s.ws.role.dugu.grade = 9;
    s.ws.role.gl18.grade = 18;
    s.g.sheet(s.ws);
    const after = s.packets.filter((p) => p.id === 380).at(-1).b;
    const d = table.dichCanKinh[11], u = table.dugu.reduce((n, v) => n + v.attack, 0), l = table.gl18[17];
    assert.equal(atk(after) - atk(before), d.attack + u + l.attack);
    assert.equal(hp(after) - hp(before), d.hp + table.dugu.reduce((n, v) => n + v.hp, 0) + l.hp);
    for (const [id, body, state] of [[760, u8(0), 770], [762, u8(0), 771], [766, u8(0), 772]]) {
      assert.equal(s.g.handle(s.ws, id, body), true);
      assert.ok(s.packets.some((p) => p.id === state), "answered " + state);
    }
  } finally { s.g.effects.close(); }
});

test("a cast of the learned chưởng carries its tổ hợp skills through the skill pipeline", () => {
  const s = game({
    known: { 88002: { level: 12, slot: 1 }, 53012: { level: 50, slot: 0 }, 52002: { level: 100, slot: 0 }, 53008: { level: 100, slot: 0 } },
    gl18: { grade: 12, lucky: 0, mix: [53012, 52002, 0, 0] },
  });
  try {
    const cast = Buffer.alloc(8); cast.writeInt32BE(88002); cast.writeUInt32BE(500001, 4);
    const hp = s.dummy.actor.hp;
    s.g.handle(s.ws, 200, cast);
    assert.ok(s.dummy.actor.hp < hp, "the chưởng hits");
    assert.ok(s.g.effects.has(s.dummy, 53012), "Ngũ Độc Kỳ Kinh rode the cast");
    assert.ok(s.g.effects.has(s.dummy, 52002), "Hóa Công Đại Pháp rode the cast");
    // Đại Kim Cang Lực multiplies the hit when it is in a slot.
    const plain = game({ known: { 88002: { level: 12, slot: 1 } }, gl18: { grade: 12, lucky: 0, mix: [0, 0, 0, 0] } });
    const kim = game({ known: { 88002: { level: 12, slot: 1 }, 53008: { level: 100, slot: 0 } }, gl18: { grade: 12, lucky: 0, mix: [53008, 0, 0, 0] } });
    try {
      const hit = (x) => { const before = x.dummy.actor.hp; x.g.handle(x.ws, 200, cast); return before - x.dummy.actor.hp; };
      const a = hit(plain), b = hit(kim);
      assert.ok(b > a, `Kim Cang ${b} > plain ${a}`);
    } finally { plain.g.effects.close(); kim.g.effects.close(); }
  } finally { s.g.effects.close(); }
});
