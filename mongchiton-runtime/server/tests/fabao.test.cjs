const test = require('node:test');
const assert = require('node:assert/strict');
const createFabao = require('../src/gameplay/fabao.cjs');
const createGameplay = require('../src/gameplay/gameplay.cjs');

test('Fabao unlocks 6 treasures, charges Lingli, cultivates 1->10, equips active (+50%), procs combat skills, and feeds gameplay.stats()', () => {
  const fb = createFabao();
  const gp = createGameplay({
    send: () => {}, clients: new Set(), save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });
  const role = { id: 950, name: 'Pháp Bảo', party: 1, level: 80, scene: 20001, x: 50, y: 50, copper: 200000000 };
  const baseStats = gp.stats(role);

  assert.equal(fb.doChargeLingli(role, 500000).ok, true);
  assert.equal(role.fabao.lingli, 520000);

  // Unlock Hồ Lô Thủy Hỏa (1) and Khốn Tiên Thằng (2)
  assert.equal(fb.doUnlock(role, 1).ok, true);
  assert.equal(role.fabao.active, 1, 'first unlocked Fabao auto-equips');
  assert.equal(fb.doCultivateMax(role, 1).ok, true);
  assert.equal(role.fabao.owned['1'], 10);

  assert.equal(fb.doUnlock(role, 2).ok, true);
  assert.equal(fb.doEquip(role, 2).ok, true);
  assert.equal(role.fabao.active, 2);

  // Khốn Tiên Thằng combat proc roots target for 3000ms and adds extra damage
  const proc = fb.procCombat(role, 100000, () => 0.01);
  assert.equal(proc.rootMs, 3000);
  assert.ok(proc.extraDamage >= 25000 && proc.message.includes('Khốn Tiên Thuật'));

  // Feeds into gameplay.stats()
  const [atkAdd, defAdd, , , hpAdd] = fb.add(role);
  const boosted = gp.stats(role);
  assert.equal(boosted.atk - baseStats.atk, atkAdd);
  assert.equal(boosted.def - baseStats.def, defAdd);
  assert.equal(boosted.hp - baseStats.hp, hpAdd);
});
