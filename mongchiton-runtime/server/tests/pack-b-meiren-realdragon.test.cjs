const test = require('node:test');
const assert = require('node:assert/strict');
const createMeiren = require('../src/gameplay/meiren.cjs');
const createRealDragon = require('../src/gameplay/real-dragon.cjs');
const createGameplay = require('../src/gameplay/gameplay.cjs');
const skillStats = require('../src/combat/skill-stats.cjs');

test('Pack B data contains all 45 Beauties and all 8 Real Dragon meridians (172 acupoints + 8 completion bonuses = 180 records)', () => {
  const mr = createMeiren();
  const rd = createRealDragon();
  assert.equal(mr.data.meirens.length, 45);
  assert.equal(mr.data.meirens[0].name, 'Tiểu Long Nữ');
  assert.equal(rd.data.meridians.length, 8);
  const nodeTotal = rd.data.meridians.reduce((s, m) => s + m.nodes.length, 0);
  assert.equal(nodeTotal, 172, '172 acupoints across 8 Real Dragon meridians');
});

test('Meiren recruit, star-up, and active deploy (+50%) feed real stats into gameplay.stats()', () => {
  const mr = createMeiren();
  const gp = createGameplay({
    send: () => {}, clients: new Set(), save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });
  const role = { id: 910, name: 'Hiệp Khách', party: 1, level: 80, scene: 20001, x: 50, y: 50, copper: 50000000 };
  const base = gp.stats(role);

  assert.equal(mr.doRecruit(role, 1001).ok, true);
  assert.equal(role.meiren.owned['1001'], 1);
  assert.equal(role.meiren.active, 1001, 'first recruited Beauty auto-deploys');

  const after1 = mr.add(role);
  assert.ok(after1[0] > 0 && after1[4] > 0, 'Tiểu Long Nữ adds ATK and HP');

  assert.equal(mr.doStarUp(role, 1001).ok, true);
  assert.equal(role.meiren.owned['1001'], 2);
  const after2 = mr.add(role);
  assert.ok(after2[0] > after1[0], 'star-up increases ATK');

  // Recruit Song Nhi (1002) and deploy her
  assert.equal(mr.doRecruit(role, 1002).ok, true);
  assert.equal(mr.doDeploy(role, 1002).ok, true);
  assert.equal(role.meiren.active, 1002);
  const comp = mr.activeCompanion(role);
  assert.ok(comp && comp.name.includes('Song Nhi') && comp.model > 0, 'activeCompanion returns visible map companion info');

  const boosted = gp.stats(role);
  const [atkAdd, defAdd, , , hpAdd] = mr.add(role);
  assert.equal(boosted.atk - base.atk, atkAdd);
  assert.equal(boosted.def - base.def, defAdd);
  assert.equal(boosted.hp - base.hp, hpAdd);

  // Recall active Beauty
  assert.equal(mr.doRecall(role).ok, true);
  assert.equal(role.meiren.active, 0);
  assert.equal(mr.activeCompanion(role), null);
  assert.equal(mr.doRecall(role).ok, false, 'recalling when none active returns error');
});

test('Real Dragon Meridian opens acupoints, completes meridians, and grants both combat stats and +500 skill tiers per meridian', () => {
  const rd = createRealDragon();
  const gp = createGameplay({
    send: () => {}, clients: new Set(), save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });
  const role = { id: 911, name: 'Chân Long', party: 1, level: 80, scene: 20001, x: 50, y: 50, copper: 500000000 };
  gp.init(role);
  const baseSkillLv = skillStats.level(role, 50000);
  const baseStats = gp.stats(role);

  assert.equal(rd.doOpen(role, 1).ok, true);
  assert.equal(role.realDragon['1'], 1);

  // Open all 8 meridians completely
  assert.equal(rd.doOpenAll(role).ok, true);
  const sum = rd.summary(role);
  assert.equal(sum.completedMeridians, 8);
  assert.equal(sum.openedTotal, 172);
  assert.ok(sum.total.voCong >= 4000, 'all 8 Real Dragon meridians grant at least +4,000 skill tiers');

  assert.equal(skillStats.level(role, 50000) - baseSkillLv, sum.total.voCong, 'skillStats.level() includes Real Dragon skill tiers');
  const boosted = gp.stats(role);
  assert.ok(boosted.atk > baseStats.atk && boosted.hp > baseStats.hp);
});
