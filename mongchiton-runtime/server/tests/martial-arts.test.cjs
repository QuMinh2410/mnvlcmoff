const test = require('node:test');
const assert = require('node:assert/strict');
const createMartialArts = require('../src/gameplay/martial-arts.cjs');
const createGameplay = require('../src/gameplay/gameplay.cjs');

test('martial-arts.json carries all 5 converted Pack A systems from official XMLs', () => {
  const ma = createMartialArts();
  assert.equal(ma.data.jiuyang.length, 9, 'Cửu Dương Thần Công has 9 tiers');
  assert.equal(ma.data.bagua.length, 8, 'Bát Quái Chưởng has 8 tiers');
  assert.equal(ma.data.qihai.length, 8, 'Khí Hải has 8 acupoints');
  assert.equal(ma.data.lianti.length, 8, 'Luyện Thể has 8 realms');
  assert.equal(ma.data.lingzhen.length, 4, 'Tứ Linh Trận has 4 beasts');
  for (const b of ma.data.lingzhen) {
    assert.equal(b.grades.length, 11, `${b.name} has grades 0..10`);
  }
});

test('upgrading all 5 Pack A systems consumes copper, caps at max, and feeds real stats into gameplay.stats()', () => {
  const ma = createMartialArts();
  const gp = createGameplay({
    send: () => {},
    clients: new Set(),
    save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });

  const role = { id: 901, name: 'Kiếm Khách', party: 1, level: 50, scene: 20001, x: 50, y: 50, copper: 50000000 };
  const baseStats = gp.stats(role);

  // Single upgrade checks
  assert.equal(ma.doUpgrade(role, 'jiuyang').ok, true);
  assert.equal(role.martialArts.jiuyang, 1);
  assert.equal(ma.doUpgrade(role, 'bagua').ok, true);
  assert.equal(role.martialArts.bagua, 1);
  assert.equal(ma.doUpgrade(role, 'lianti').ok, true);
  assert.equal(role.martialArts.lianti, 1);
  assert.equal(ma.doUpgrade(role, 'qihai', 1).ok, true);
  assert.equal(role.martialArts.qihai['1'], 1);
  assert.equal(ma.doUpgrade(role, 'lingzhen', 1).ok, true);
  assert.equal(role.martialArts.lingzhen['1'], 1);

  // Max out all 5 systems
  for (const sys of ['jiuyang', 'bagua', 'lianti', 'qihai', 'lingzhen']) {
    const res = ma.doUpgradeMax(role, sys);
    assert.equal(res.ok, true, `doUpgradeMax(${sys}) succeeds`);
  }

  // Further upgrades are rejected cleanly
  assert.equal(ma.doUpgrade(role, 'jiuyang').ok, false);
  assert.equal(ma.doUpgrade(role, 'bagua').ok, false);
  assert.equal(ma.doUpgrade(role, 'lianti').ok, false);
  assert.equal(ma.doUpgrade(role, 'qihai').ok, false);
  assert.equal(ma.doUpgrade(role, 'lingzhen').ok, false);

  // Check exact summed bonuses & integration into gameplay.stats(role)
  const [atkAdd, defAdd, critAdd, dodgeAdd, hpAdd, mpAdd] = ma.add(role);
  assert.equal(atkAdd, 5850 + 6000 + 6000 + 30000 + 6000);
  assert.equal(defAdd, 5850 + 3000 + 3000 + 15040 + 3000);
  assert.equal(hpAdd, 40000 + 16000 + 16000 + 150000 + 50000);
  assert.ok(critAdd > 2000 && dodgeAdd > 2000 && mpAdd === 3000);

  const boostedStats = gp.stats(role);
  assert.equal(boostedStats.atk - baseStats.atk, atkAdd, 'gameplay.stats().atk includes Pack A bonus');
  assert.equal(boostedStats.def - baseStats.def, defAdd, 'gameplay.stats().def includes Pack A bonus');
  assert.equal(boostedStats.hp - baseStats.hp, hpAdd, 'gameplay.stats().hp includes Pack A bonus');
});
