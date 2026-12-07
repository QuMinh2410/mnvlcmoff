const test = require('node:test');
const assert = require('node:assert/strict');
const createMeditation = require('../src/gameplay/meditation.cjs');
const createMonsterAI = require('../src/gameplay/monster-ai.cjs');
const { Writer } = require('../src/network/codec.cjs');

test('meditation.tick regenerates HP, MP, and zhenqi with 1102 x2 and 6002 Song Tu multipliers', () => {
  let qiPushed = 0, changed = 0;
  const med = createMeditation({
    send: () => {},
    world: { observers: () => [] },
    auto: { stop: () => {} },
    allowed: () => true,
    notice: () => {},
  });
  const ws = {
    ready: true,
    role: {
      level: 10,
      meditating: true,
      combat: { hp: 500, mp: 100 },
      zhenqi: { now: 0, max: 10000 },
    },
  };
  med.tick(ws, {
    stats: () => ({ hp: 1000, mp: 500 }),
    mana: () => ws.role.combat.mp,
    zhenqiMult: 2,
    spouseBonus: 1.2,
    onChange: () => changed++,
    onZhenqi: () => qiPushed++,
    now: 10000,
  });
  assert.equal(ws.role.combat.hp, 550, '+5% max HP');
  assert.equal(ws.role.combat.mp, 125, '+5% max MP');
  // Base = 10 + 10*2 = 30; * 2 (1102) * 1.2 (6002 Song Tu) = 72
  assert.equal(ws.role.zhenqi.now, 72);
  assert.equal(qiPushed, 1);
  assert.equal(changed, 1);
});

test('monsterAI slows down movement (53021/5002) and attack cadence (53019)', () => {
  const actor = {
    id: 10000001,
    cfgId: 1001,
    x: 10,
    y: 10,
    spawnX: 10,
    spawnY: 10,
    hp: 100,
    maxHp: 100,
    entity: { id: 10000001, scene: 20001 },
    ai: { next: 0, attack: 0, target: 1, goal: null },
  };
  const player = { id: 1, x: 11, y: 10, peer: { ready: true, role: { id: 1 } } };
  const activeDebuffs = new Set([5002, 53019]);
  const ai = createMonsterAI({
    world: {
      instances: new Map([[20001, { entities: new Map([[1, player]]) }]]),
      observers: () => [],
      move: () => {},
    },
    collision: { canStep: () => true },
    effects: { blocked: () => false, has: (_e, id) => activeDebuffs.has(id) },
    send: () => {},
    alive: () => true,
    hurt: () => {},
  });
  ai.tick(20001, new Map([[actor.id, actor]]), 1000);
  assert.equal(actor.ai.next, 1600, 'slowed monster waits 600ms instead of 400ms');
  assert.equal(actor.ai.attack, 3080, '53019-debuffed monster attacks every 2080ms instead of 1600ms');
});

test('gameplay.state emits S1406 Ct.Append when skills have +N tier bonuses', () => {
  const packets = [];
  const ws = {
    ready: true,
    role: {
      id: 100001,
      party: 1,
      head: 10,
      level: 20,
      scene: 20001,
      x: 90,
      y: 94,
      known: { 51011: { level: 5, slot: 1 } },
    },
  };
  const g = require('../src/gameplay/gameplay.cjs')({
    send: (_ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => {},
    clients: new Set([ws]),
    world: { instances: new Map(), instance: () => ({ entities: new Map() }), add: () => {}, observers: () => [ws] },
    collision: { maps: new Map() },
  });
  try {
    g.init(ws.role);
    ws.role.meridian.tier = 1;
    ws.role.meridian.hoThe = true;
    g.state(ws);
    const appendPkt = packets.find((p) => p.id === 1406);
    assert.ok(appendPkt, 'S1406 Ct.Append emitted');
    const count = appendPkt.b[0];
    assert.ok(count >= 1);
    const entries = [];
    for (let i = 0; i < count; i++) {
      entries.push([appendPkt.b.readInt32BE(1 + i * 6), appendPkt.b.readUInt16BE(5 + i * 6)]);
    }
    const found = entries.find(([id]) => id === 51011);
    assert.ok(found && found[1] >= 3, '51011 carries +3 append tier from full meridian');
  } finally {
    g.effects.close();
  }
});
