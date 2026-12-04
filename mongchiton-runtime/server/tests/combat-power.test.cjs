const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Writer } = require("../src/network/codec.cjs");
const combatPower = require("../src/gameplay/combat-power.cjs");
const createRanking = require("../src/gameplay/ranking.cjs");

// --- combat-power.compute: the number from the server's own stats + the LOCAL weights ---

test("combat power sums the server stats with the documented LOCAL weights", () => {
  const W = combatPower.WEIGHTS;
  const role = { level: 20 };
  const stats = { atk: 300, def: 120, hp: 5000, mp: 800, pp: 150, crit: 40, dodge: 30 };
  const expected = Math.floor(
    stats.atk * W.atk + stats.def * W.def + stats.hp * W.hp + stats.mp * W.mp +
    stats.pp * W.pp + stats.crit * W.crit + stats.dodge * W.dodge + role.level * W.level,
  );
  assert.equal(combatPower.compute(role, stats), expected);
  // Monotone: more attack means more power.
  assert.ok(combatPower.compute(role, { ...stats, atk: stats.atk + 100 }) > expected);
  // Robust to missing fields.
  assert.equal(combatPower.compute({}, {}), Math.floor(1 * W.level));
});

// --- ranking "Lực chiến" board: decoded request 500/501/502 -> response 510/511/512 ---

function parse511(b) {
  let p = 0;
  const u8 = () => b.readUInt8(p++);
  const i32 = () => { const v = b.readInt32BE(p); p += 4; return v; };
  const u32 = () => { const v = b.readUInt32BE(p); p += 4; return v; };
  const u16 = () => { const v = b.readUInt16BE(p); p += 2; return v; };
  const f64 = () => { const v = b.readDoubleBE(p); p += 8; return v; };
  const str = () => { const n = b.readUInt16BE(p); p += 2; const v = b.toString("utf8", p, p + n); p += n; return v; };
  const head = { type: u8(), scope: u8(), level: i32(), page: u8(), seq: u8(), ver: u32(), zero: u8(), pages: u8(), mine: u16() };
  const rows = [];
  for (let n = u8(); n > 0; n--) rows.push({ id: i32(), name: str(), value: f64(), rank: u16(), guild: str() });
  return { head, rows };
}

function setup() {
  const sent = [];
  const roles = [
    { id: 1, name: "An", level: 10, _p: 1000 },
    { id: 2, name: "Binh", level: 10, _p: 5000 },
    { id: 3, name: "Cuong", level: 20, _p: 3000 },
  ];
  const handle = createRanking({
    send: (to, id, fn) => { const w = new Writer(); fn(w); sent.push({ to, id, b: w.bytes() }); },
    roles: () => roles,
    clients: [],
    writeItem: () => {},
    power: (r) => r._p, // stub standing in for gameplay.power(r)
  });
  return { sent, roles, handle };
}

test("the catalog (500 -> 510) advertises a Lực chiến board", () => {
  const { sent, handle } = setup();
  const ws = { role: { id: 1, level: 10 } };
  handle(ws, 500, Buffer.alloc(4));
  const b = sent.find((p) => p.id === 510).b;
  assert.ok(b.toString("utf8").includes("Lực chiến"), "board name present in catalog");
});

test("List request (501) answers 511 with each player's power, sorted, and the requester's own rank", () => {
  const { sent, handle } = setup();
  const ws = { role: { id: 1, level: 10 } };
  const body = Buffer.alloc(10); // type,scope,page,seq, 4 unused, u16 searchLen=0
  body[0] = 8; // board 8 = Lực chiến
  body[2] = 1; // page 1
  handle(ws, 501, body);
  const { head, rows } = parse511(sent.find((p) => p.id === 511).b);
  assert.equal(head.type, 8);
  // Sorted by power desc: Binh 5000, Cuong 3000, An 1000.
  assert.deepEqual(rows.map((r) => [r.name, r.value, r.rank]), [
    ["Binh", 5000, 1],
    ["Cuong", 3000, 2],
    ["An", 1000, 3],
  ]);
  // "mine" is the requester (An)'s rank — so the player is shown their own power position,
  // and the rows are an inspect of every other player's power.
  assert.equal(head.mine, 3);
});

test("Stats request (502) returns the player's own rank on the Lực chiến board", () => {
  const { sent, handle } = setup();
  const ws = { role: { id: 2, level: 10 } }; // Binh, the strongest
  handle(ws, 502, Buffer.alloc(0));
  const b = sent.find((p) => p.id === 512).b;
  // Body: u8 count, then per board u8 id, u16 rank(scope0), u16 rank(scope1).
  let p = 0;
  const count = b.readUInt8(p++);
  let found = null;
  for (let i = 0; i < count; i++) { const id = b.readUInt8(p); const r0 = b.readUInt16BE(p + 1); p += 5; if (id === 8) found = r0; }
  assert.equal(found, 1, "Binh is rank 1 on combat power");
});
