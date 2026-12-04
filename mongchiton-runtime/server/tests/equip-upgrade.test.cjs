const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path");
const { WebSocket } = require("ws");
const { Writer } = require("../src/network/codec.cjs");
const codec = require("../src/network/codec.cjs");
const createEquip = require("../src/gameplay/equip-upgrade.cjs");
const inventory = require("../src/gameplay/inventory.cjs");
const cfg = require("../data/equip-upgrade.json");

const WEAPON = 900101; // Kiếm Tân Thủ (local), position 1, attack 20
const ARMOR = 900102;  // Áo Tân Thủ (local), position 3, defence 12
const STONE = cfg.strengthen.material;  // 1004
const LUCKY = cfg.strengthen.luckyItem; // 1011
const PROTECT = cfg.strengthen.protectItem; // 1006
const WASH = cfg.reroll.material;       // 1003
const INNATE = cfg.innate.material;     // 1021
const ASCEND = cfg.ascend.material;     // 9109

// ---- direct-module harness (same shape as tuteng.test.cjs) --------------------------------------
function harness(slots, opts = {}) {
  const packets = [];
  let saves = 0;
  const role = { level: 60, copper: 50_000_000, inventory: { pages: 1, slots, cooldown: 0 } };
  const ws = { ready: true, role };
  const grant = (r, id, n) => {
    const s = r.inventory.slots;
    const stack = s.find((it) => it.id === id && it.slot >= 100);
    if (stack) stack.count += n;
    else { let slot = 100; while (s.some((it) => it.slot === slot)) slot++; s.push({ slot, id, count: n }); }
    return true;
  };
  const m = createEquip({
    send: (w2, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => saves++,
    inventory: { snapshot: () => {}, body: () => {}, grant },
    self: () => {}, sheet: () => {}, resources: () => {},
    ...opts,
  });
  return {
    m, ws, role, packets,
    saves: () => saves,
    item: (slot) => role.inventory.slots.find((it) => it.slot === slot),
    count: (id) => role.inventory.slots.filter((it) => it.id === id && it.slot >= 100).reduce((n, it) => n + it.count, 0),
    last: (id) => packets.filter((p) => p.id === id).at(-1),
  };
}
const infoBody = (op, slot) => new Writer().u8(op).i16(slot).i32(0).bytes();
const startBody = (slot, material, extra) => new Writer().i16(slot).i32(material).u8(extra).bytes();
const agreeBody = (op, slot, yes) => new Writer().u8(op).i16(slot).u8(yes).bytes();
// S720 Info: u8 op, i16 slot, i32 itemId, i32 rate, i32 cost, i32 material, i32 count, i32 reward, i32 extra
const readInfo = (b) => ({ op: b[0], slot: b.readInt16BE(1), itemId: b.readInt32BE(3), rate: b.readInt32BE(7), cost: b.readInt32BE(11), material: b.readInt32BE(15), count: b.readInt32BE(19), reward: b.readInt32BE(23), extra: b.readInt32BE(27) });
// S722 Result: u8 op, u8 ok, i16 slot
const readResult = (b) => ({ op: b[0], ok: b[1], slot: b.readInt16BE(2) });
// S723 Confirm: u8 op, i16 slot, then two lists of u8 n, n×(u8 type, i32 val, i32 max)
function readConfirm(b) {
  let o = 3; const list = () => { const n = b[o++]; const a = []; for (let i = 0; i < n; i++) { a.push({ type: b[o], val: b.readInt32BE(o + 1), max: b.readInt32BE(o + 5) }); o += 9; } return a; };
  return { op: b[0], slot: b.readInt16BE(1), old: list(), fresh: list() };
}

// ---- packet layout / validate -------------------------------------------------------------------
test("codec accepts the 7-byte start packets and rejects a wrong size", () => {
  for (const id of [701, 703, 704, 710, 711, 717]) {
    codec.validate(id, Buffer.alloc(7));
    assert.throws(() => codec.validate(id, Buffer.alloc(6)), /length/);
  }
  // Info (700) and Agree (708) are shared with Đồ Đằng and already registered.
  codec.validate(700, Buffer.alloc(7));
  codec.validate(708, Buffer.alloc(4));
});

test("instance record tail round-trips stars/opts/gems/innate/ascend", () => {
  const it = { slot: 1, id: WEAPON, count: 1, dur: 3, durMax: 10, innate: 2, ascend: 1, stars: [1, 1, 1], opts: [{ type: 1, val: 50 }, { type: 5, val: 200 }], gems: [{ id: 6101, type: 1, val: 30 }], cvType: 3, cvVal: 4 };
  const w = new Writer(); inventory.writeInstanceTail(w, it); const b = w.bytes();
  let o = 0;
  assert.equal(b.readInt32BE(o), 3); o += 4;          // dur
  assert.equal(b[o++], 2);                            // innate
  assert.equal(b[o++], 3);                            // nStars
  for (let i = 0; i < 3; i++) assert.equal(b[o++], 1);
  assert.equal(b[o++], 2);                            // nOpts
  assert.equal(b[o], 1); assert.equal(b.readInt32BE(o + 1), 50); o += 5;
  assert.equal(b[o], 5); assert.equal(b.readInt32BE(o + 1), 200); o += 5;
  assert.equal(b.readInt32BE(o), 10); o += 4;         // durMax
  assert.equal(b[o++], 1);                            // nGems
  assert.equal(b.readInt32BE(o), 6101); assert.equal(b[o + 4], 1); assert.equal(b.readInt32BE(o + 5), 30); o += 9;
  assert.equal(b[o++], 3);                            // cvFlags (cvType 3)
  assert.equal(b[o++], 4);                            // cvVal
  assert.equal(b[o++], 1);                            // ascend
  assert.equal(o, b.length);
});

test("a plain item's tail is byte-identical to the old fixed 27-byte layout", () => {
  const it = { slot: 100, id: WEAPON, count: 1, dur: 7, durMax: 10 };
  const w = new Writer(); inventory.writeInstanceTail(w, it);
  // old layout: i32 dur, u8 0, u8 0, u8 0, i32 durMax, u8 0, u8 cvType, u8 cvVal, u8 0
  const old = new Writer().i32(7).u8(0).u8(0).u8(0).i32(10).u8(0).u8(0).u8(0).u8(0).bytes();
  assert.deepEqual(w.bytes(), old);
});

// ---- Cường hóa (strengthen) ---------------------------------------------------------------------
test("strengthen info: cost rises and success rate falls with level", () => {
  const h = harness([{ slot: 1, id: WEAPON, count: 1 }]);
  h.m.handle(h.ws, 700, infoBody(1, 1));
  const at0 = readInfo(h.last(720).b);
  assert.equal(at0.rate, cfg.strengthen.rate[0]);
  assert.equal(at0.cost, cfg.strengthen.copper[0]);
  assert.equal(at0.material, STONE);
  // move the item to level 5 and re-ask
  h.item(1).stars = Array(5).fill(1);
  h.m.handle(h.ws, 700, infoBody(1, 1));
  const at5 = readInfo(h.last(720).b);
  assert.ok(at5.rate < at0.rate, "rate falls");
  assert.ok(at5.cost > at0.cost, "cost rises");
  assert.ok(at5.count >= at0.count, "material count rises");
});

test("a successful strengthen raises stars and the stat bonus; cost scales each level", () => {
  const h = harness([{ slot: 1, id: WEAPON, count: 1 }, { slot: 100, id: STONE, count: 100 }], { random: () => 0 });
  const before = h.role.copper, stones0 = h.count(STONE);
  h.m.handle(h.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(h.item(1)), 1, "stars -> 1");
  assert.equal(readResult(h.last(722).b).ok, 1);
  assert.equal(h.role.copper, before - cfg.strengthen.copper[0]);
  assert.equal(h.count(STONE), stones0 - cfg.strengthen.materialCount[0]);
  const b1 = createEquip.bonuses(h.role).atk;
  assert.equal(b1, cfg.strengthen.atkInc[0], "atk bonus = level-1 increment");
  // climb to +5 and confirm the stat bonus is the rising cumulative sum
  for (let i = 0; i < 4; i++) h.m.handle(h.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(h.item(1)), 5);
  const sum5 = cfg.strengthen.atkInc.slice(0, 5).reduce((a, n) => a + n, 0);
  assert.equal(createEquip.bonuses(h.role).atk, sum5);
  assert.ok(cfg.strengthen.atkInc[4] > cfg.strengthen.atkInc[0], "gain per level rises");
});

test("a failed strengthen: keeps the level below safeLevel, drops one at/above it, and a Hồn Phù holds it", () => {
  // below safeLevel: fail keeps the level
  const low = harness([{ slot: 1, id: WEAPON, count: 1, stars: [1, 1] }, { slot: 100, id: STONE, count: 100 }], { random: () => 0.9999 });
  low.m.handle(low.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(low.item(1)), 2, "low-level failure keeps the level");
  assert.equal(readResult(low.last(722).b).ok, 0);
  // at safeLevel with no charm: drops one
  const drop = harness([{ slot: 1, id: WEAPON, count: 1, stars: Array(cfg.strengthen.safeLevel).fill(1) }, { slot: 100, id: STONE, count: 100 }], { random: () => 0.9999 });
  drop.m.handle(drop.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(drop.item(1)), cfg.strengthen.safeLevel - 1, "high-level failure drops one");
  // at safeLevel with a Hồn Phù: holds the level and spends the charm
  const held = harness([{ slot: 1, id: WEAPON, count: 1, stars: Array(cfg.strengthen.safeLevel).fill(1) }, { slot: 100, id: STONE, count: 100 }, { slot: 101, id: PROTECT, count: 1 }], { random: () => 0.9999 });
  held.m.handle(held.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(held.item(1)), cfg.strengthen.safeLevel, "charm holds the level");
  assert.equal(held.count(PROTECT), 0, "the charm is consumed");
});

test("Đá May Mắn raises the success rate (C701 extra = crystals to spend)", () => {
  const lvl = 3, roll = 0.85, rollInt = Math.floor(roll * 10000);
  const base = cfg.strengthen.rate[lvl];
  assert.ok(rollInt >= base, "the chosen roll fails at the base rate");
  const need = Math.ceil((rollInt - base + 1) / cfg.strengthen.luckyBoost);
  // control: no crystals -> the pessimistic roll fails and the level is unchanged
  const no = harness([{ slot: 1, id: WEAPON, count: 1, stars: Array(lvl).fill(1) }, { slot: 100, id: STONE, count: 100 }], { random: () => roll });
  no.m.handle(no.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(no.item(1)), lvl, "no crystals -> fails");
  // with the crystals the same roll clears the (boosted) rate
  const h = harness([{ slot: 1, id: WEAPON, count: 1, stars: Array(lvl).fill(1) }, { slot: 100, id: STONE, count: 100 }, { slot: 101, id: LUCKY, count: 20 }], { random: () => roll });
  h.m.handle(h.ws, 701, startBody(1, STONE, need));
  assert.equal(createEquip.starLevel(h.item(1)), lvl + 1, "lucky crystals pushed the roll over");
  assert.equal(h.count(LUCKY), 20 - need, "only the crystals needed were spent");
});

test("strengthen refuses and consumes nothing without the real stone in the bag", () => {
  const h = harness([{ slot: 1, id: WEAPON, count: 1 }], { random: () => 0 });
  const before = h.role.copper;
  h.m.handle(h.ws, 701, startBody(1, STONE, 0));
  assert.equal(createEquip.starLevel(h.item(1)), 0);
  assert.equal(h.role.copper, before, "no copper spent on a refusal");
});

// ---- Khảm ngọc (gems) ---------------------------------------------------------------------------
test("gem inlay writes a socket and remove returns the gem to the bag", () => {
  const h = harness([{ slot: 3, id: ARMOR, count: 1 }, { slot: 100, id: 6101, count: 1 }]);
  h.m.handle(h.ws, 710, startBody(3, 6101, 0));
  assert.deepEqual(h.item(3).gems, [{ id: 6101, type: cfg.gems.catalog["6101"].type, val: cfg.gems.catalog["6101"].val }]);
  assert.equal(h.count(6101), 0, "the gem left the bag");
  assert.equal(readResult(h.last(722).b).ok, 1);
  // the gem bonus reaches the stat sum
  assert.equal(createEquip.bonuses(h.role).atk, cfg.gems.catalog["6101"].val);
  // remove returns it
  h.m.handle(h.ws, 711, startBody(3, ARMOR, 0));
  assert.equal(h.item(3).gems, undefined, "socket cleared");
  assert.equal(h.count(6101), 1, "the gem came back to the bag");
});

test("gem inlay refuses a non-gem item id and a full item", () => {
  const h = harness([{ slot: 3, id: ARMOR, count: 1 }, { slot: 100, id: 9999, count: 1 }]);
  h.m.handle(h.ws, 710, startBody(3, 9999, 0));
  assert.equal(h.item(3).gems, undefined);
  assert.equal(readResult(h.last(722).b).ok, 0);
  // fill all sockets, then one more is refused
  const full = harness([{ slot: 3, id: ARMOR, count: 1, gems: Array(cfg.gems.maxSockets).fill({ id: 6101, type: 1, val: 30 }) }, { slot: 100, id: 6102, count: 1 }]);
  full.m.handle(full.ws, 710, startBody(3, 6102, 0));
  assert.equal(full.item(3).gems.length, cfg.gems.maxSockets, "no over-socketing");
  assert.equal(full.count(6102), 1, "the gem was not consumed");
});

// ---- Tẩy luyện (reroll opts) --------------------------------------------------------------------
test("reroll offers old vs new opts and the player keeps the new set with C708 yes", () => {
  const h = harness([{ slot: 3, id: ARMOR, count: 1, opts: [{ type: 7, val: 5 }] }, { slot: 100, id: WASH, count: 10 }], { random: () => 0 });
  const before = h.role.copper, stones0 = h.count(WASH);
  h.m.handle(h.ws, 703, startBody(3, WASH, 0));
  const conf = readConfirm(h.last(723).b);
  assert.equal(conf.op, cfg.reroll.op);
  assert.deepEqual(conf.old, [{ type: 7, val: 5, max: conf.old[0]?.max }]);
  assert.ok(conf.fresh.length >= cfg.reroll.lines.min, "a fresh set was rolled");
  assert.equal(h.role.copper, before - cfg.reroll.copper, "copper spent at roll time");
  assert.equal(h.count(WASH), stones0 - cfg.reroll.materialCount);
  // keep new
  h.m.handle(h.ws, 708, agreeBody(cfg.reroll.op, 3, 1));
  assert.deepEqual(h.item(3).opts.map((o) => o.type), conf.fresh.map((o) => o.type), "new opts applied");
  assert.equal(readResult(h.last(722).b).ok, 1);
});

test("reroll keeps the old opts with C708 no (materials still spent)", () => {
  const h = harness([{ slot: 3, id: ARMOR, count: 1, opts: [{ type: 2, val: 9 }] }, { slot: 100, id: WASH, count: 10 }], { random: () => 0 });
  h.m.handle(h.ws, 703, startBody(3, WASH, 0));
  h.m.handle(h.ws, 708, agreeBody(cfg.reroll.op, 3, 0));
  assert.deepEqual(h.item(3).opts, [{ type: 2, val: 9 }], "old opts kept");
  assert.equal(readResult(h.last(722).b).ok, 0);
});

// ---- Thiên sinh / Thăng cấp ---------------------------------------------------------------------
test("innate and ascend raise their instance bytes and feed the stat sum", () => {
  const inn = harness([{ slot: 3, id: ARMOR, count: 1 }, { slot: 100, id: INNATE, count: 10 }], { random: () => 0 });
  inn.m.handle(inn.ws, 704, startBody(3, INNATE, 0));
  assert.equal(inn.item(3).innate, 1);
  assert.equal(createEquip.bonuses(inn.role).crit, cfg.innate.critInc[0]);

  const asc = harness([{ slot: 1, id: WEAPON, count: 1 }, { slot: 100, id: ASCEND, count: 20 }], { random: () => 0 });
  asc.m.handle(asc.ws, 717, startBody(1, ASCEND, 0));
  assert.equal(asc.item(1).ascend, 1);
  assert.equal(createEquip.bonuses(asc.role).atk, cfg.ascend.atkInc[0]);
});

// ---- persistence --------------------------------------------------------------------------------
test("stars/opts/gems/innate/ascend round-trip through JSON persistence", () => {
  const role = { inventory: { slots: [{ slot: 1, id: WEAPON, count: 1, stars: [1, 1, 1], ascend: 1 }, { slot: 3, id: ARMOR, count: 1, opts: [{ type: 2, val: 40 }], gems: [{ id: 6101, type: 1, val: 30 }], innate: 2 }] } };
  const before = createEquip.bonuses(role);
  const after = createEquip.bonuses(JSON.parse(JSON.stringify(role)));
  assert.deepEqual(after, before);
  assert.ok(before.atk > 0 && before.hp > 0);
});

// ---- admin edit ---------------------------------------------------------------------------------
test("admin equip-forge sets stars/opts/gems/innate/ascend on a worn item, validated", () => {
  const { ACTIONS, AdminError } = require("../src/admin/actions.cjs");
  const r = { inventory: { pages: 1, slots: [{ slot: 1, id: WEAPON, count: 1 }] } };
  const run = (body) => ACTIONS["equip-forge"].run(r, body, {});
  const msg = run({ slot: 1, stars: 7, innate: 3, ascend: 2, gems: [6101, 6102], opts: [{ type: 3, val: 12 }] });
  assert.match(msg, /cường hóa/);
  const it = r.inventory.slots[0];
  assert.equal(createEquip.starLevel(it), 7);
  assert.equal(it.innate, 3);
  assert.equal(it.ascend, 2);
  assert.equal(it.gems.length, 2);
  assert.deepEqual(it.opts, [{ type: 3, val: 12 }]);
  // validation rejects out-of-range, a non-gem id, an empty slot and a no-op
  assert.throws(() => run({ slot: 1, stars: 999 }), AdminError);
  assert.throws(() => run({ slot: 1, gems: [9999] }), AdminError);
  assert.throws(() => run({ slot: 99 }), AdminError);
  assert.throws(() => run({ slot: 1 }), AdminError);
});

// ---- the stat path actually reaches the sheet / combat (full gameplay factory) ------------------
test("an enhanced weapon raises atk in the character sheet (S113/S380)", () => {
  const { World } = require("../src/world/world.cjs");
  const packets = [], world = new World({ enter: () => {}, leave: () => {} });
  const ws = { ready: true, role: { id: 1, party: 1, level: 60, head: 10, scene: 20001, x: 90, y: 94, known: {}, inventory: { pages: 1, slots: [{ slot: 1, id: WEAPON, count: 1 }, { slot: 3, id: ARMOR, count: 1 }], cooldown: 0 } } };
  const g = require("../src/gameplay/gameplay.cjs")({ send: (p, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); }, world, clients: new Set([ws]), save: () => {} });
  try {
    g.init(ws.role);
    ws.entity = { id: 1, scene: 20001, x: 90, y: 94, peer: ws };
    world.add(ws.entity);
    g.self(ws); g.sheet(ws);
    const atk113 = () => packets.filter((p) => p.id === 113).at(-1).b.readInt32BE(26);
    const atk380 = () => packets.filter((p) => p.id === 380).at(-1).b.readInt32BE(34);
    const base113 = atk113(), base380 = atk380();
    // +5 on the weapon
    assert.equal(g.equipUpgrade.setStars(ws.role.inventory.slots[0], 5), null);
    g.self(ws); g.sheet(ws);
    const gain = cfg.strengthen.atkInc.slice(0, 5).reduce((a, n) => a + n, 0);
    assert.equal(atk113() - base113, gain, "S113 atk reflects the enhancement");
    assert.equal(atk380() - base380, gain, "S380 sheet atk reflects the enhancement");
  } finally { g.effects.close(); g.jump.close(); }
});

// ---- one enhance over the wire (spawning) -------------------------------------------------------
test("over the wire: an admin-equipped weapon is strengthened and the sheet updates", { timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mct-equip-"));
  const port = 42617, state = path.join(dir, "state.json");
  let child; const sockets = [];
  const frame = (id, body) => { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; };
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await delay(10); } throw Error("timeout"); };
  const api = async (route, body) => (await fetch(`http://127.0.0.1:${port}/api/${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  const admin = async (id, action, body) => (await fetch(`http://127.0.0.1:${port}/admin-api/roles/${id}/${action}`, { method: "POST", headers: { "content-type": "application/json", "x-vlcm-admin": "1" }, body: JSON.stringify(body) })).json();
  try {
    child = spawn(process.execPath, ["server/index.cjs"], { env: { ...process.env, OPEN_LOGIN: "1", ADMIN_LOCAL: "1", TRAINING_DUMMY: "1", MYSQL_URL: "", REDIS_URL: "", PORT: String(port), STATE_FILE: state, SAVE_INTERVAL_MS: "60000" }, stdio: ["ignore", "pipe", "pipe"] });
    await once(child.stdout, "data");
    const { token } = await api("login", { account: "an" });
    const { role } = await api("role/create", { token, name: "AnRen", party: 1, head: 10 });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws); await once(ws, "open");
    const messages = []; ws.on("message", (b) => messages.push(b));
    const hello = Buffer.alloc(8 + Buffer.byteLength(token)); hello.writeUInt16BE(3); hello.writeUInt16BE(Buffer.byteLength(token), 2); hello.write(token, 4); hello.writeInt32BE(role.id, 4 + Buffer.byteLength(token)); ws.send(frame(1, hello));
    await until(() => messages.some((b) => b.readInt32BE(2) === 102));
    const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
    await until(() => messages.some((b) => b.readInt32BE(2) === 103));
    // admin-equip a weapon, hand over strengthen stones and copper (role is online -> refresh pushes 380)
    assert.equal((await admin(role.id, "item-add", { itemId: WEAPON, equip: true })).ok, true);
    assert.equal((await admin(role.id, "item-add", { itemId: STONE, count: 10 })).ok, true);
    assert.equal((await admin(role.id, "basic", { copper: 10_000_000 })).ok, true);
    await until(() => messages.some((b) => b.readInt32BE(2) === 380));
    const sheetAtk = () => { const s = messages.filter((b) => b.readInt32BE(2) === 380).at(-1); return s.subarray(6).readInt32BE(34); };
    messages.length = 0;
    // ask for a fresh sheet baseline
    ws.send(frame(370, Buffer.alloc(0)));
    await until(() => messages.some((b) => b.readInt32BE(2) === 380));
    const before = sheetAtk();
    messages.length = 0;
    // C701 strengthen the worn weapon (slot 1) — level 0 is 100%, so this always succeeds
    ws.send(frame(701, startBody(1, STONE, 0)));
    await until(() => messages.some((b) => b.readInt32BE(2) === 722) && messages.some((b) => b.readInt32BE(2) === 380));
    const res = messages.find((b) => b.readInt32BE(2) === 722).subarray(6);
    assert.equal(res[1], 1, "strengthen succeeded over the wire");
    assert.equal(sheetAtk() - before, cfg.strengthen.atkInc[0], "sheet atk rose by the +1 increment");
  } finally {
    for (const ws of sockets) ws.terminate();
    if (child && child.exitCode === null) { const exit = once(child, "exit"); child.kill(); await exit; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
