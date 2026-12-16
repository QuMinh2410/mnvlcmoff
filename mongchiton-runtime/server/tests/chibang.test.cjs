const test = require('node:test');
const assert = require('node:assert/strict');
const createChiBang = require('../src/gameplay/chibang.cjs');
const createGameplay = require('../src/gameplay/gameplay.cjs');

test('ChiBang upgrades 0->8 via blessing, switches Angel/Demon branches, toggles flight, and feeds stats into gameplay.stats()', () => {
  const cb = createChiBang();
  const gp = createGameplay({
    send: () => {}, clients: new Set(), save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });
  const role = { id: 940, name: 'Vũ Dực', party: 1, level: 80, scene: 20001, x: 50, y: 50, copper: 200000000 };
  const baseStats = gp.stats(role);

  assert.equal(cb.doToggleFly(role).ok, false, 'cannot fly before Tier 1');
  assert.equal(cb.doUpgrade(role, () => 0.5).ok, true);
  assert.equal(cb.doUpgradeMax(role).ok, true);
  assert.equal(role.chibang.tier, 8, 'maxed to Tier 8');
  assert.equal(cb.doUpgrade(role).ok, false, 'rejects upgrade past Tier 8');

  // Angel branch boosts DEF/HP (+20%), Demon branch boosts ATK/Crit (+20%)
  const angelStats = cb.add(role);
  assert.equal(cb.doSwitchBranch(role, 'demon').ok, true);
  const demonStats = cb.add(role);
  assert.ok(demonStats[0] > angelStats[0], 'Demon branch has higher ATK than Angel');
  assert.ok(angelStats[4] > demonStats[4], 'Angel branch has higher HP than Demon');

  // Flight toggle works at Tier 1+
  assert.equal(cb.doToggleFly(role).ok, true);
  assert.equal(role.chibang.flying, true);

  // Combat proc fires Vũ Dực Linh Hóa + Vũ Dực Tâm Hồn at Tier 8
  const proc = cb.procCombat(role, 100000, () => 0.01);
  assert.equal(proc.extraDamage, 20000 + 35000, '+20% Tâm Hồn + 35% Linh Hóa');
  assert.ok(proc.heal > 0 && proc.message.includes('Vũ Dực Linh Hóa'));

  // Feeds into gameplay.stats()
  const boosted = gp.stats(role);
  assert.equal(boosted.atk - baseStats.atk, demonStats[0]);
  assert.equal(boosted.hp - baseStats.hp, demonStats[4]);
});
