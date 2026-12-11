const test = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const createWorldBoss = require('../src/gameplay/world-boss.cjs');
const createPlayerBots = require('../src/gameplay/player-bots.cjs');

function makeEnv() {
  const packets = [];
  const send = (ws, id, fn) => {
    const w = new Writer();
    if (fn) fn(w);
    packets.push({ to: ws.role?.id || 0, id, b: w.bytes() });
  };
  const entities = new Map();
  const world = {
    instances: new Map([[20160, { entities }]]),
    add(e) { entities.set(e.id, e); },
    remove(e) { entities.delete(e.id); },
    move(e, x, y) { e.x = x; e.y = y; },
    observers(e) { return [...entities.values()].filter((x) => x.peer).map((x) => x.peer); },
  };
  const clients = new Set();
  const dummies = new Map();
  const activity = {
    rows: [
      { id: 1082, name: 'Hoắc Đô', model: 10019, sceneId: 20160, map: 'Xích Doan', x: 48, y: 19, times: ['12:30'] },
    ],
  };
  const bossActor = {
    id: 30160001, cfgId: 1082, name: 'Hoắc Đô', level: 50,
    x: 48, y: 19, spawnX: 48, spawnY: 19, hp: 100000, maxHp: 100000, respawning: false,
    entity: { id: 30160001, scene: 20160, x: 48, y: 19 },
  };
  dummies.set(20160, new Map([[bossActor.id, bossActor]]));
  entities.set(bossActor.id, bossActor.entity);

  const granted = [];
  const hurts = [];
  const appliedEffects = [];
  let clock = 1_700_000_000_000;

  const human1 = {
    ready: true, readyState: 1, isBot: false,
    role: { id: 101, name: 'Hiệp Khách A', level: 60, scene: 20160, x: 47, y: 19, copper: 0, exp: 0, zhenqi: { now: 0, max: 99999 }, combat: { hp: 5000, mp: 1000 } },
    entity: { id: 101, scene: 20160, x: 47, y: 19, peer: null },
  };
  human1.entity.peer = human1;
  const human2 = {
    ready: true, readyState: 1, isBot: false,
    role: { id: 102, name: 'Hiệp Khách B', level: 60, scene: 20160, x: 49, y: 19, copper: 0, exp: 0, zhenqi: { now: 0, max: 99999 }, combat: { hp: 5000, mp: 1000 } },
    entity: { id: 102, scene: 20160, x: 49, y: 19, peer: null },
  };
  human2.entity.peer = human2;
  clients.add(human1); clients.add(human2);
  world.add(human1.entity); world.add(human2.entity);

  const wb = createWorldBoss({
    send, clients, world, activity, dummies,
    effects: { apply: (e, eff) => appliedEffects.push({ id: e.id, eff }) },
    grant: (r, id, count) => granted.push({ roleId: r.id, id, count }),
    reward: (r, exp, copper) => { r.exp += exp; r.copper += copper; return 0; },
    stats: () => ({ hp: 5000, mp: 1000, atk: 500 }),
    hurt: (ws, d, mult) => hurts.push({ id: ws.role.id, boss: d.id, mult }),
    now: () => clock,
  });

  return {
    wb, bossActor, human1, human2, packets, granted, hurts, appliedEffects,
    clients, world, dummies,
    advance: (ms) => { clock += ms; },
  };
}

test('World Boss records damage ranking, distributes top/last-hit rewards, and respawns on timer', () => {
  const env = makeEnv();
  assert.equal(env.wb.isWorldBoss(env.bossActor), true);
  env.wb.recordDamage(env.bossActor, 101, 'Hiệp Khách A', 60000);
  env.wb.recordDamage(env.bossActor, 102, 'Hiệp Khách B', 40000);
  assert.deepEqual(env.wb.rankingOf(1082).map((x) => x.id), [101, 102]);

  env.bossActor.hp = 0;
  env.bossActor.respawning = true;
  const res = env.wb.onKilled(env.bossActor, 102, 'Hiệp Khách B');
  assert.equal(res.handled, true);
  // Top 1 (101) gets 50000 exp, 200000 copper; Top 2 (102) gets 30000 exp + 120000 + 100000 lastHitBonus
  assert.equal(env.human1.role.exp, 50000);
  assert.equal(env.human1.role.copper, 200000);
  assert.equal(env.human2.role.exp, 30000);
  assert.equal(env.human2.role.copper, 220000);
  assert.ok(env.granted.some((g) => g.roleId === 101 && g.id === 9298 && g.count === 5));
  assert.ok(env.granted.some((g) => g.roleId === 102 && g.id === 9298 && g.count === 2));
  // Broadcast S108 World chat & S112 notice
  assert.ok(env.packets.some((p) => p.id === 108));
  assert.ok(env.packets.some((p) => p.id === 112));

  // Status shows dead with respawn timer
  const stDead = env.wb.status().find((b) => b.id === 1082);
  assert.equal(stDead.alive, false);
  assert.ok(stDead.respawnInSec > 0);

  // Advance past respawnSeconds (1800s) -> tick auto-spawns boss
  env.advance(1801 * 1000);
  env.wb.tick();
  assert.equal(env.bossActor.respawning, false);
  assert.equal(env.bossActor.hp, env.bossActor.maxHp);
});

test('World Boss AI triggers enrage at <= 30% HP and periodic AOE slam with debuff', () => {
  const env = makeEnv();
  env.bossActor.hp = 25000; // 25% HP -> enrage
  const players = [env.human1.entity, env.human2.entity];
  const fired = env.wb.tickBossAI(env.bossActor, players);
  assert.equal(fired, true);
  assert.equal(env.bossActor.bossState.enraged, true);
  assert.equal(env.hurts.length, 2, 'AOE hits both nearby players');
  assert.ok(env.hurts[0].mult > 1.5, 'AOE + Enrage multiplier applied');
  assert.equal(env.appliedEffects.length, 2, 'debuff applied to both targets');
  assert.ok(env.packets.some((p) => p.id === 214), 'AOE skill packet S214 broadcast');
});

test('Player Bot AI farms monsters, retaliates/hunts in PK, rallies to World Boss, and replies to chat', () => {
  const packets = [];
  const send = (ws, id, fn) => {
    const w = new Writer();
    if (fn) fn(w);
    packets.push({ to: ws.role?.id || 0, id, b: w.bytes() });
  };
  const entitiesByScene = new Map([
    [20001, new Map()],
    [20160, new Map()],
  ]);
  const world = {
    add(e) { entitiesByScene.get(e.scene)?.set(e.id, e); },
    remove(e) { entitiesByScene.get(e.scene)?.delete(e.id); },
    move(e, x, y) { e.x = x; e.y = y; },
    observers(e) { return [...(entitiesByScene.get(e.scene)?.values() || [])].filter((x) => x.peer).map((x) => x.peer); },
  };
  const clients = new Set();
  const scenes = new Map([
    [20001, { id: 20001, name: 'Chung Nam Sơn 2', permitPvp: true }],
    [20160, { id: 20160, name: 'Xích Doan', permitPvp: true }],
  ]);
  const collision = { canStep: () => true };

  // Human observer in scene 20001 (level 50, eligible for PK)
  const human = {
    ready: true, readyState: 1, isBot: false,
    role: { id: 501, name: 'Người Chơi', level: 50, scene: 20001, x: 42, y: 40, combat: { hp: 3000, mp: 500 } },
    entity: { id: 501, scene: 20001, x: 42, y: 40, peer: null },
  };
  human.entity.peer = human;
  clients.add(human);
  world.add(human.entity);

  const mob = {
    id: 20001001, cfgId: 1001, name: 'Sói Xám', level: 20, x: 41, y: 40, hp: 200, maxHp: 200, respawning: false,
    entity: { id: 20001001, scene: 20001, x: 41, y: 40 },
  };
  world.add(mob.entity);
  const actors20001 = new Map([[mob.id, mob]]);

  const pvpHits = [];
  const killedMobs = [];
  const gameplay = {
    init(r) { r.known ||= {}; r.combat ||= { hp: 2000, mp: 500 }; },
    stats: () => ({ hp: 2000, mp: 500, atk: 250 }),
    dummy: () => {},
    actorsInScene: (sceneId) => (sceneId === 20001 ? actors20001 : new Map()),
    killMonster: (m, killerId) => { m.respawning = true; killedMobs.push({ mob: m.id, killerId }); },
    engageMonster: () => {},
    pvp: {
      reason: (a, v) => (a.role.pkMode === 3 && v.role.level >= 30 ? '' : 'blocked'),
      hit: (a, v, dmg, skill) => { pvpHits.push({ from: a.role.id, to: v.role.id, dmg, skill }); return { hp: 2500 }; },
    },
  };

  let clock = 1_700_000_000_000;
  const bots = createPlayerBots({
    send, clients, world, collision, scenes, gameplay,
    writeEntity: () => {},
    landing: () => ({ x: 40, y: 40 }),
    worldBoss: { rows: [{ id: 1082, sceneId: 20160 }], isWorldBoss: () => false, recordDamage: () => {} },
    now: () => clock,
    random: () => 0.1,
  });

  // 1. Spawn a farmer bot and tick -> farms & kills nearby mob
  bots.setEnabled(true);
  // Clear default roster for deterministic test
  for (const b of bots.list()) bots.removeBot(b.id);
  const farmer = bots.spawnBot({ name: 'Test Farmer', party: 2, level: 55, scene: 20001, x: 40, y: 40, personality: 'farmer' });
  clock += 2000;
  bots.tick();
  assert.equal(killedMobs.length, 1, 'farmer bot killed nearby monster');
  assert.equal(killedMobs[0].killerId, farmer.id);
  assert.ok(packets.some((p) => p.id === 214 && p.to === 501), 'human observer saw bot skill cast');

  // 2. PK retaliation: human hits farmer -> farmer switches pkMode=3 and hits human back
  bots.onBotHurt(farmer.id, human.role.id);
  assert.equal(farmer.ws.role.pkMode, 3);
  clock += 2000;
  bots.tick();
  assert.equal(pvpHits.length, 1, 'farmer retaliated in PK');
  assert.equal(pvpHits[0].to, human.role.id);

  // 3. Chat reply: human says "chào" -> bot schedules and sends S108 reply
  const chatBefore = packets.filter((p) => p.id === 108).length;
  bots.onPlayerChat(human, 0, 'chào mọi người');
  clock += 4000;
  bots.tick();
  const chatAfter = packets.filter((p) => p.id === 108).length;
  assert.ok(chatAfter > chatBefore, 'bot replied to human chat over S108');

  // 4. Boss rally: boss_raider bot moves to World Boss map on spawn & announces in World chat
  const raider = bots.spawnBot({ name: 'Test Raider', party: 1, level: 115, scene: 20001, x: 40, y: 40, personality: 'boss_raider', gearTier: 'top' });
  const worn = raider.ws.role.inventory.slots.filter((s) => s.slot < 100);
  assert.ok(worn.length >= 12, 'top bot wears full mid-to-high gear set');
  assert.equal(worn[0].stars, 12, 'top bot gear enhanced to +12');
  const appearance = require('../src/gameplay/appearance.cjs');
  const lookKinds = appearance.entries(raider.ws.role).map((e) => e.kind);
  assert.ok(lookKinds.includes(2), 'bot rides a mount (kind 2)');
  assert.ok(lookKinds.includes(5), 'bot wears visible bow/flute on back (kind 5)');
  assert.ok(lookKinds.includes(52), 'bot displays Cảnh Giới aura (kind 52)');
  assert.ok(lookKinds.includes(6), 'top bot displays meridian ground halo (kind 6)');

  bots.onBossSpawn({ id: 1082, name: 'Hoắc Đô', map: 'Xích Doan', sceneId: 20160, x: 48, y: 19 });
  assert.equal(raider.ws.role.scene, 20160, 'boss_raider transferred to boss map');

  // 5. Disable cleans up all bots from clients & world
  bots.setEnabled(false);
  assert.equal(bots.list().length, 0);
  assert.equal([...clients].filter((c) => c.isBot).length, 0);
});

test('Player Bots banter with each other in World Chat and list farmed drops on real Stall Market', () => {
  const packets = [];
  const send = (ws, id, fn) => {
    const w = new Writer();
    if (fn) fn(w);
    packets.push({ to: ws.role?.id || 0, id, b: w.bytes() });
  };
  const entities = new Map();
  const world = {
    add(e) { entities.set(e.id, e); },
    remove(e) { entities.delete(e.id); },
    move(e, x, y) { e.x = x; e.y = y; },
    observers() { return [...entities.values()].filter((x) => x.peer).map((x) => x.peer); },
  };
  const clients = new Set();
  const scenes = new Map([[20001, { id: 20001, name: 'Chung Nam Sơn 2', permitPvp: true }]]);
  const collision = { canStep: () => true };

  const human = {
    ready: true, readyState: 1, isBot: false,
    role: { id: 601, name: 'Đại Gia', level: 80, scene: 20001, x: 40, y: 40, copper: 500000, wallet: { gold: 0, locked: 0 }, inventory: { slots: [], pages: 2 }, combat: { hp: 5000, mp: 1000 } },
    entity: { id: 601, scene: 20001, x: 40, y: 40, peer: null },
  };
  human.entity.peer = human;
  clients.add(human);
  world.add(human.entity);

  const mob = {
    id: 20001099, cfgId: 1001, name: 'Hắc Hổ', level: 60, x: 41, y: 40, hp: 100, maxHp: 100, respawning: false,
    entity: { id: 20001099, scene: 20001, x: 41, y: 40 },
  };
  world.add(mob.entity);
  const actors = new Map([[mob.id, mob]]);

  const gameplay = {
    init(r) { r.known ||= {}; r.combat ||= { hp: 3000, mp: 500 }; },
    stats: () => ({ hp: 3000, mp: 500, atk: 500 }),
    dummy: () => {},
    actorsInScene: () => actors,
    killMonster: (m) => { m.respawning = true; },
    engageMonster: () => {},
    drops: { roll: () => [{ itemId: 9298, count: 2, quality: 4 }] },
    pvp: { reason: () => 'blocked', hit: () => null },
  };

  let clock = 1_700_000_000_000;
  const bots = createPlayerBots({
    send, clients, world, collision, scenes, gameplay,
    writeEntity: () => {}, landing: () => ({ x: 40, y: 40 }),
    worldBoss: { rows: [], isWorldBoss: () => false, recordDamage: () => {} },
    now: () => clock, random: () => 0.1,
  });
  bots.setEnabled(true);
  for (const b of bots.list()) bots.removeBot(b.id);

  const botA = bots.spawnBot({ name: 'Lệnh Hồ Xung', party: 2, level: 90, scene: 20001, x: 40, y: 40, personality: 'farmer' });
  const botB = bots.spawnBot({ name: 'Đông Phương', party: 4, level: 110, scene: 20001, x: 43, y: 40, personality: 'farmer' });
  const initialStallRows = botA.ws.role.stall.rows.length;
  assert.ok(initialStallRows >= 1, 'bot stall seeded on spawn');

  // 1. Bot A kills mob -> drops 9298 -> lists on stall + advertises in World Chat + triggers Bot B banter
  clock += 2000;
  bots.tick();
  assert.ok(botA.ws.role.stall.rows.some((r) => r.item.id === 9298), 'farmed drop 9298 listed on bot stall');
  const chatsBeforeBanter = packets.filter((p) => p.id === 108).length;
  assert.ok(chatsBeforeBanter >= 1, 'bot advertised farmed drop in World Chat');

  // Advance 5s -> Bot B banter reply fires!
  clock += 5500;
  bots.tick();
  const chatsAfterBanter = packets.filter((p) => p.id === 108).length;
  assert.ok(chatsAfterBanter > chatsBeforeBanter, 'second bot chimed in with World Chat banter');

  // 2. Human opens Stall Market & buys the farmed 9298 directly from Bot A
  const createStall = require('../src/gameplay/stall.cjs');
  const received = [];
  const stall = createStall({
    send, clients, roles: () => [human.role], extraRoles: () => bots.roles(),
    onSold: (owner, buyer, entry) => bots.onBotSold(owner, buyer, entry),
    save: () => {},
    inventory: {
      receive: (r, items) => { received.push(...items); return true; },
      snapshot: () => {}, wallet: () => {},
    },
    mail: { deliver: () => {} },
    now: () => clock,
  });

  // C2125 Market
  const wMkt = new Writer().i16(1).u8(10).str('');
  stall.handle(human, 2125, wMkt.bytes());
  assert.ok(packets.some((p) => p.id === 2142), 'market lists bot stalls');

  // C2124 Buy the 9298 lot from Bot A
  const lot = botA.ws.role.stall.rows.find((r) => r.item.id === 9298);
  const chatBeforeBuy = packets.filter((p) => p.id === 108).length;
  const wBuy = new Writer().i32(botA.id).i16(lot.slot).u32(lot.lot).i32(lot.item.id).i32(lot.copper).i32(lot.gold).i32(lot.item.count);
  stall.handle(human, 2124, wBuy.bytes());
  assert.equal(received.length, 1, 'human received item bought from bot stall');
  assert.equal(received[0].id, 9298);
  assert.ok(packets.filter((p) => p.id === 108).length > chatBeforeBuy, 'bot thanked buyer in World Chat');
});

test('Cổ Mộ Mật Thất (20217) is entered via visible NPC 1656 Truyền Tống in Tương Dương, spawns 120 fast-respawn combo mobs and an 8-hour super World Boss', () => {
  const path = require('node:path');
  const { loadScenes } = require('../src/world/scene-layers.cjs');
  const { CollisionMaps } = require('../src/map/collision.cjs');
  const secretChamber = require('../src/gameplay/secret-chamber.cjs');
  const monsters = require('../src/gameplay/monsters.cjs');
  const createActivity = require('../src/gameplay/activity.cjs');
  const createInstances = require('../src/gameplay/instances.cjs');

  const root = path.join(__dirname, '../..');
  const { scenes } = loadScenes(path.join(root, 'resolved-data/scene'), []);
  secretChamber.applyScenes(scenes);

  assert.equal(scenes.get(20217).name, 'Cổ Mộ Mật Thất');
  assert.ok(!scenes.get(20002).trans.some((t) => t.target === 20217), 'no direct portal in Tương Dương');
  assert.ok(!scenes.get(20014).trans.some((t) => t.target === 20217), 'no direct portal in Cổ Mộ');

  const col = new CollisionMaps(scenes, path.join(root, 'resolved-data/map'), []);
  const sent = [];
  const worldMock = { add() {}, remove() {}, observers: () => [] };
  const inst = createInstances({
    send: (_ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, b: w.bytes() }); },
    clients: new Set(), save: () => {}, world: worldMock, scenes, collision: col,
  });
  assert.ok(!inst.floorScenes.has(20217), 'openMap 20217 is not treated as a timed private copy');

  const wsNear = { ready: true, role: { id: 701, name: 'Hiệp Khách', level: 50, scene: 20002, x: 59, y: 67, combat: { hp: 1000 } } };
  inst.handle(wsNear, 650, new Writer().i32(1656).bytes());
  assert.ok(sent.some((p) => p.id === 670 && p.b.toString('utf8').includes('Cổ Mộ Mật Thất')), 'S670 Truyền Tống list includes Cổ Mộ Mật Thất');

  // C651 Enter (npcId=1656, mapId=20217, mode=1, muc=0) -> warps directly to shared live scene 20217
  inst.handle(wsNear, 651, new Writer().i32(1656).i32(20217).u8(1).u8(0).bytes());
  assert.equal(wsNear.role.scene, 20217, 'warped into Cổ Mộ Mật Thất via NPC 1656 Truyền Tống');
  assert.equal(wsNear.place, null, 'shared live scene, not private dungeon copy');

  const grid = col.maps.get(20217);
  const spawned = monsters.spawns(20217, grid);
  const boss = spawned.find((m) => m.cfgId === 1783);
  const farmMobs = spawned.filter((m) => m.placement === 'local-secret-chamber' && m.cfgId !== 1783);

  assert.ok(boss, 'center World Boss spawned');
  assert.equal(boss.name, 'Thi Vương');
  assert.equal(boss.maxHp, 2000000000);
  assert.equal(boss.x, 80);
  assert.equal(boss.y, 52);
  assert.equal(farmMobs.length, 120, '120 farming mobs spawned for continuous PVE combo');
  assert.ok(farmMobs.every((m) => m.fastRespawnMs === 1500 && !grid.solid(m.x, m.y)), 'every mob is walkable with 1.5s respawn');

  // Verify World Boss respawn timer is 8 hours (28800s)
  const act = createActivity({ send: () => {}, clients: new Set(), collision: col });
  const bossRow = act.rows.find((r) => r.id === 1783);
  assert.ok(bossRow, 'boss registered in activity.cjs BOSS tab');
  assert.equal(bossRow.respawnSeconds, 28800);

  let clock = 1_700_000_000_000;
  const wb = createWorldBoss({
    send: () => {}, clients: new Set(), world: { add() {}, remove() {}, observers: () => [] },
    activity: act, dummies: new Map([[20217, new Map([[boss.id, { ...boss, hp: 0, respawning: true, entity: { scene: 20217 } }]])]]),
    now: () => clock,
  });
  const res = wb.onKilled({ ...boss, entity: { scene: 20217 } }, 101, 'Hiệp Khách');
  assert.equal(res.handled, true);
  assert.equal(res.respawnAt, clock + 28800 * 1000, 'respawns after exactly 8 hours');
});

test('World Boss toughness scales HP (min 300M, cap 2B), reduces damage (72%/84%), and caps per-hit damage (2.5%/1.5% MaxHP)', () => {
  const act = {
    rows: [
      { id: 1842, name: 'Bạch Hổ', sceneId: 20162, map: 'Map A', x: 10, y: 10, times: [] },
      { id: 1761, name: 'Lý Mạc Sầu', sceneId: 20161, map: 'Map B', x: 10, y: 10, times: [] },
    ],
  };
  const wb = createWorldBoss({
    send: () => {}, clients: new Set(), world: { add() {}, remove() {}, observers: () => [] },
    activity: act, dummies: new Map(),
  });

  // Low-HP boss (5,000) gets raised to minHp floor (300,000,000)
  const weakBoss = { cfgId: 1842, maxHp: 5000, hp: 5000, entity: { scene: 20162 } };
  assert.equal(wb.applyToughness(weakBoss), true);
  assert.equal(weakBoss.maxHp, 300000000);
  assert.equal(weakBoss.hp, 300000000);

  // High-HP boss (273,325,000 * 5 = 1,366,625,000) stays under 2B cap
  const strongBoss = { cfgId: 1761, maxHp: 273325000, hp: 273325000, entity: { scene: 20161 } };
  assert.equal(wb.applyToughness(strongBoss), true);
  assert.equal(strongBoss.maxHp, 1366625000);

  // Normal mitigation: 72% DR on moderate hit (1,000,000 -> 280,000)
  assert.equal(wb.mitigateDamage(weakBoss, 1000000), 280000);

  // Huge hit (500,000,000) is capped at 2.5% of Max HP (300M * 0.025 = 7,500,000)
  assert.equal(wb.mitigateDamage(weakBoss, 500000000), 7500000);

  // Enraged mitigation: 84% DR (1,000,000 -> 160,000) and 1.5% Max HP cap (4,500,000)
  weakBoss.bossState = { enraged: true };
  assert.equal(wb.mitigateDamage(weakBoss, 1000000), 160000);
  assert.equal(wb.mitigateDamage(weakBoss, 500000000), 4500000);

  // Ordinary monster is untouched
  const normalMob = { cfgId: 1400, maxHp: 12000, hp: 12000, entity: { scene: 20217 } };
  assert.equal(wb.applyToughness(normalMob), false);
  assert.equal(wb.mitigateDamage(normalMob, 500000), 500000);
});

