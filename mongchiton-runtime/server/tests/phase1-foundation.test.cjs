const test = require('node:test');
const assert = require('node:assert/strict');
const { level, bonus } = require('../src/combat/skill-stats.cjs');
const { acupoint } = require('../src/combat/effects.cjs');
const timing = require('../src/combat/timing.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const skills = require('../data/skills.json');

test('skill-stats merges +N tiers from dantian, jingjie, amulet and full meridian', () => {
  const minimal = { known: { 51011: { level: 5 } } };
  assert.equal(level(minimal, 51011), 5);
  assert.equal(minimal.dantian, undefined, 'must not mutate minimal role');

  const boosted = {
    known: { 51011: { level: 5 }, 52001: { level: 3 } },
    dantian: { level: 1, zhufu: 0, learned: 0 },
    jingjie: { level: 1, zhufu: 0, weilie: false },
    amulet: { grade: 8, relics: [{ id: 10001, skill: 52001, level: 2 }], legend: false },
    meridian: { tier: 1, hoThe: true, process: Array(8).fill(0), qihai: [] },
  };
  assert.ok(bonus(boosted, 51011) >= 3, 'school skill gets full meridian +3 plus dantian/jingjie');
  assert.equal(level(boosted, 51011), 5 + bonus(boosted, 51011));
  assert.ok(bonus(boosted, 52001) >= 5, 'jianghu skill gets amulet relic +2 and full meridian +3');
});

test('effects.acupoint uses skillLevel() including +N tier bonuses', () => {
  const defs = new Map(skills.map((s) => [s.id, s]));
  const caster = {
    party: 1,
    known: { 53010: { level: 1 } },
    meridian: { tier: 1, hoThe: true, process: Array(8).fill(0), qihai: [] },
  };
  const target = { peer: { role: { known: {} } } };
  // Effective level = 1 + 3 = 4 -> chance = 0.08, duration = 80ms
  const proc = acupoint({
    caster,
    target,
    skill: { party: 1, mode: 1, showOrder: 2 },
    definitions: defs,
    random: () => 0.05,
  });
  assert.ok(proc, 'proc fires with boosted 8% chance at random=0.05 (would fail at base 2%)');
  assert.equal(proc.duration, 80);
});

test('inventory allows drugType 16/17/18 potions (30101, 30201, 30301, 900025)', () => {
  const sent = [];
  const inv = createInventory({
    send: (_ws, id) => sent.push(id),
    save: () => {},
    stats: () => ({ hp: 1000, mp: 500, pp: 100 }),
    mana: (ws) => ws.role.combat.mp,
    self: () => {},
    sheet: () => {},
    resources: () => {},
  });
  const ws = {
    ready: true,
    role: {
      level: 10,
      combat: { hp: 500, mp: 200, pp: 20 },
      inventory: {
        pages: 1,
        cooldown: 0,
        slots: [
          { slot: 100, id: 900025, count: 2 },
          { slot: 101, id: 30101, count: 2 },
          { slot: 102, id: 30201, count: 2 },
          { slot: 103, id: 30301, count: 2 },
        ],
      },
    },
  };
  const use = (id, slot) => {
    ws.role.inventory.cooldown = 0;
    const b = Buffer.alloc(10);
    b.writeInt32BE(id, 0);
    b.writeInt16BE(slot, 4);
    b.writeInt32BE(1, 6);
    inv.handle(ws, 260, b);
  };
  use(900025, 100);
  assert.equal(ws.role.combat.hp, 800, 'Sữa Ngựa restores 300 HP');
  use(30101, 101);
  assert.equal(ws.role.combat.hp, 1000, 'Quy Đơn restores HP up to max');
  use(30201, 102);
  assert.equal(ws.role.combat.mp, 300, 'Ninh Hoàn restores 100 MP');
  use(30301, 103);
  assert.equal(ws.role.combat.pp, 70, 'Linh Lộ restores 50 SP/PP');
});

test('timing.attackSpeed includes equipped bow atkSpeed', () => {
  const base = timing.attackSpeed({});
  const withBow = timing.attackSpeed({
    weapon: { bow: { id: 8, use: true }, xiao: { id: 0, use: false }, hidden: { id: 0 } },
  });
  assert.equal(withBow, base + 100, 'Hậu Nghệ Thần Cung adds +100 attackSpeed');
});
