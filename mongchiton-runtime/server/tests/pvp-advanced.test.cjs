// Advanced PK decoded from the client (docs/PROTOCOL-PK.md): pkExempt (Ám sát / Báo thù / Tỷ võ),
// the guild-flag buffs, the hard-locked hubs, the poison DoT on a player, and the arena level bypass.
const { test } = require("node:test"), assert = require("node:assert/strict");
const { Writer } = require("../src/network/codec.cjs");
const createPvp = require("../src/gameplay/pvp.cjs");
const RULES = require("../data/pk-rules.json");

function setup({ guilds = [], now = () => Date.now(), duelOpp = () => false,
  arenaMatch = () => false, duelMatch = () => false, onDuelDeath = () => {} } = {}) {
  const sent = [], notices = [], deaths = [];
  const scenes = new Map([
    [20003, { id: 20003, permitPvp: true }],
    [20002, { id: 20002, permitPvp: false }],   // Tương Dương — hard-locked hub
    [20001, { id: 20001, permitPvp: false }],   // soft no-PK map (a guild flag can open it)
  ]);
  const peer = (id, name) => {
    const ws = { ready: true, role: { id, name, level: 40, scene: 20003, x: 10, y: 10, exp: 0, copper: 0, combat: { hp: 1000, effects: {} } } };
    ws.entity = { id, scene: 20003, x: 10, y: 10, peer: ws };
    return ws;
  };
  const a = peer(1, "A"), b = peer(2, "B"), c = peer(3, "C");
  const clients = new Set([a, b, c]);
  const roles = () => [...clients].map(p => p.role).concat(guilds);
  const pvp = createPvp({
    send: (to, id, fn) => { const w = new Writer(); fn(w); sent.push({ to, id, b: w.bytes() }); },
    clients, scenes, roles, save: () => {}, notice: (ws, text) => notices.push({ ws, text }),
    world: { observers: e => [...clients].filter(p => p.role.scene === e.scene) },
    members: () => [], hp: r => r.combat.hp, maxHp: () => 1000, def: () => 100, now,
    duelOpp, arenaMatch, duelMatch, onDuelDeath,
    died: (ws, killer, mode = 0) => { deaths.push({ ws, killer, mode }); ws.role.combat.hp = 0; }, refresh: () => {},
  });
  return { pvp, a, b, c, sent, notices, deaths, scenes };
}
const mode = (pvp, ws, m) => pvp.handle(ws, 0x320, Buffer.from([m]));
const toSafe = (scene, ...peers) => { for (const p of peers) { p.role.scene = scene; p.entity.scene = scene; } };

test("pkExempt: a revenge target is hit regardless of peace mode, safe map and low level", () => {
  const { pvp, a, b } = setup();
  // Peace mode, a safe map and a level-10 victim all block a normal PK...
  toSafe(20001, a, b); b.role.level = 10;
  assert.match(pvp.reason(a, b), /cấm PK/);
  // ...but after Báo thù (Avenge) puts B on A's pursue list, A may hit B anywhere.
  b.role.pkEnemies; a.role.pkEnemies = { 2: 2 }; // B has beaten A twice
  pvp.handle(a, 0x79b, new Writer().u32(2).bytes());
  assert.deepEqual(a.role.pkPursue, [2]);
  assert.equal(pvp.reason(a, b), "");
  assert.equal(pvp.exemptKind(a, 2), "revenge");
});

test("avenge only pursues someone who has beaten you", () => {
  const { pvp, a, b, notices } = setup();
  pvp.handle(a, 0x79b, new Writer().u32(2).bytes());   // no hate towards B yet
  assert.ok(!a.role.pkPursue || !a.role.pkPursue.includes(2));
  assert.match(notices.pop().text, /Chỉ có thể truy kích/);
});

test("pkExempt: an assassination target is hittable and expires", () => {
  let clock = 1000; const { pvp, a, b } = setup({ now: () => clock });
  toSafe(20001, a, b);
  pvp.setCisha(a.role, 2, 5000);
  assert.equal(pvp.exemptKind(a, 2), "cisha");
  assert.equal(pvp.reason(a, b), "");
  clock += 6000;
  assert.equal(pvp.exemptKind(a, 2), "", "the contract has expired");
  assert.match(pvp.reason(a, b), /cấm PK/);
});

test("death-notice mode: a duel kill is mode 3 (tyvo), an assassination kill mode 1 (cisha)", () => {
  const { pvp, a, b, c, deaths } = setup({ duelOpp: (ws, id) => ws.role.id === 1 && id === 2 });
  mode(pvp, a, 3);
  pvp.hit(a, b, 5000, 50000);
  assert.equal(deaths.pop().mode, 3, "duel opponent → tyvo");
  pvp.setCisha(a.role, 3, 0);
  pvp.hit(a, c, 5000, 50000);
  assert.equal(deaths.pop().mode, 1, "assassination target → cisha");
});

test("Báo thù reward: killing a pursued enemy announces success and grants the local reward", () => {
  const { pvp, a, b, notices } = setup();
  mode(pvp, a, 3);
  a.role.pkEnemies = { 2: 1 };
  pvp.handle(a, 0x79b, new Writer().u32(2).bytes());
  const before = a.role.copper;
  pvp.hit(a, b, 5000, 50000);
  assert.equal(b.role.combat.hp, 0);
  assert.equal(a.role.pkAvenged, 1);
  assert.ok(!a.role.pkPursue.includes(2), "the pursued enemy is cleared after revenge");
  assert.equal(a.role.copper, before + RULES.revengeReward.copper);
  assert.ok(notices.some(n => /BÁO THÙ THÀNH CÔNG/.test(n.text)));
});

test("guild-flag buff opens PK on a normally-safe map (80005 always; 80002/80003 need a guild)", () => {
  const guild = { id: 99, guildData: { id: 5, members: [{ id: 1 }] } }; // A is in a guild
  const { pvp, a, b } = setup({ guilds: [guild] });
  mode(pvp, a, 3);
  toSafe(20001, a, b);
  assert.match(pvp.reason(a, b), /cấm PK/, "no buff: still safe");
  // 80005 on the victim always opens PK.
  b.role.combat.effects[RULES.guildFlagBuffs.always] = { until: Date.now() + 10000 };
  assert.equal(pvp.reason(a, b), "");
  delete b.role.combat.effects[RULES.guildFlagBuffs.always];
  // 80002 opens it only because A is in a guild.
  b.role.combat.effects[RULES.guildFlagBuffs.withGuild[0]] = { until: Date.now() + 10000 };
  assert.equal(pvp.reason(a, b), "");
});

test("guild-flag buff 80002 does nothing for an attacker with no guild", () => {
  const { pvp, a, b } = setup();        // A is in no guild
  mode(pvp, a, 3);
  toSafe(20001, a, b);
  b.role.combat.effects[RULES.guildFlagBuffs.withGuild[0]] = { until: Date.now() + 10000 };
  assert.match(pvp.reason(a, b), /cấm PK/);
});

test("a hard-locked hub refuses PK even with the strongest guild flag, and locks the mode", () => {
  const hub = RULES.hardLockedScenes.ids[0];
  const { pvp, a, b, sent } = setup();
  mode(pvp, a, 3);
  toSafe(hub, a, b);
  b.role.combat.effects[RULES.guildFlagBuffs.always] = { until: Date.now() + 10000 };
  assert.match(pvp.reason(a, b), /cấm PK/, "hard-locked: a flag never opens it");
  assert.ok(pvp.hardLocked(hub));
  assert.ok(pvp.lockedFor(a), "the PK mode is fixed on a hard-locked hub");
  // S810 reports locked=1 and C800 is refused there.
  sent.length = 0; pvp.tick(a);
  assert.deepEqual([...sent.find(s => s.id === 0x32a).b], [3, 1]);
  mode(pvp, a, 0);
  assert.equal(a.role.pkMode, 3, "C800 is refused on a locked map");
});

test("arena/duel matches bypass the under-level-30 protection; the open world keeps it", () => {
  let inArena = false;
  const { pvp, a, b } = setup({ arenaMatch: () => inArena });
  mode(pvp, a, 3);
  a.role.level = b.role.level = 25;
  assert.match(pvp.reason(a, b), /cấp 30/, "open world protects level 25");
  inArena = true;
  assert.equal(pvp.reason(a, b), "", "the arena admits them");
});

test("poison DoT ticks on a player victim and respects PvP rules", () => {
  const { pvp, a, b, sent } = setup();
  mode(pvp, a, 3);
  const e = { id: 53012, perSecond: 0.01, sourceId: 1, fractionalDamage: 0 }; // 1% max HP/s
  sent.length = 0;
  pvp.dot(b.entity, e, 1000);
  assert.equal(b.role.combat.hp, 990, "1% of 1000 max HP over one second");
  assert.ok(sent.some(s => s.id === 109 && s.to === b), "the hit is broadcast like a normal PK hit");
  // The source can no longer reach the victim (victim fled to a safe map): the tick does nothing.
  toSafe(20002, b);
  pvp.dot(b.entity, e, 1000);
  assert.equal(b.role.combat.hp, 990, "no DoT where the attacker may not hit the victim");
});

test("poison DoT can kill a player, routing through the PK death path", () => {
  const { pvp, a, b, deaths } = setup({ duelOpp: () => false });
  mode(pvp, a, 3);
  b.role.combat.hp = 5;
  pvp.dot(b.entity, { id: 53012, perSecond: 0.02, sourceId: 1, fractionalDamage: 0 }, 1000);
  assert.equal(b.role.combat.hp, 0);
  assert.equal(deaths.length, 1, "the victim dies through the normal PK death path");
  assert.deepEqual(b.role.pkEnemies, { 1: 1 }, "the poison kill counts as a defeat by the source");
});
