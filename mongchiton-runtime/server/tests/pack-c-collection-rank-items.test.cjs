const test = require('node:test');
const assert = require('node:assert/strict');
const createShouji = require('../src/gameplay/shouji.cjs');
const createRankAwards = require('../src/gameplay/rank-awards.cjs');
const createGameplay = require('../src/gameplay/gameplay.cjs');
const extraItems = require('../data/extra-items.json');

test('Pack C data: 40 Antique sets, 26 raw rank-award rows, and 39 new items in inventory catalog', () => {
  const sj = createShouji();
  const ra = createRankAwards();
  assert.equal(sj.data.sets.length, 40);
  assert.equal(sj.data.sets[0].name, 'Bộ Đường Tam');
  assert.equal(ra.data.rawRows.length, 26);
  assert.equal(extraItems.items.length, 39);

  // Verify the 39 new items are grantable through inventory.grant()
  const gp = createGameplay({
    send: () => {}, clients: new Set(), save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });
  const role = { id: 920, name: 'Sưu Tầm', party: 1, level: 50, scene: 20001, x: 50, y: 50, copper: 1000000 };
  gp.init(role);
  const sampleId = extraItems.items[0].id; // 42350 12 Con Giáp Lệnh
  assert.equal(gp.inventory.grant(role, sampleId, 2), true, `extra item ${sampleId} can be granted into bag`);
  assert.ok(role.inventory.slots.some((it) => it.id === sampleId && it.count === 2));
});

test('Shouji completes sets by copper or bag items, awards permanent potential points & stats into gameplay.stats()', () => {
  const sj = createShouji();
  const gp = createGameplay({
    send: () => {}, clients: new Set(), save: () => {},
    world: { add() {}, remove() {}, move() {}, observers: () => [] },
    collision: { maps: new Map() },
  });
  const role = { id: 921, name: 'Đồ Cổ', party: 1, level: 60, scene: 20001, x: 50, y: 50, copper: 50000000, free: 10 };
  const baseStats = gp.stats(role);

  assert.equal(sj.doComplete(role, 1, true).ok, true);
  assert.equal(role.free, 10 + sj.data.sets[0].points);
  assert.equal(sj.doComplete(role, 1, true).ok, false, 'duplicate set completion rejected');

  assert.equal(sj.doCompleteAll(role).ok, true);
  const sum = sj.summary(role);
  assert.equal(sum.completedCount, 40);
  const [atkAdd, defAdd, , , hpAdd] = sj.add(role);
  const boosted = gp.stats(role);
  assert.equal(boosted.atk - baseStats.atk, atkAdd);
  assert.equal(boosted.def - baseStats.def, defAdd);
  assert.equal(boosted.hp - baseStats.hp, hpAdd);
});

test('Daily Rank Awards compute live rank, grant copper/items once per day, and reset on a new day', () => {
  const ra = createRankAwards();
  const r1 = { id: 930, name: 'Top1', level: 100, exp: 0, copper: 5000000, inventory: { pages: 1, slots: [] } };
  const r2 = { id: 931, name: 'Top2', level: 50, exp: 0, copper: 100000, inventory: { pages: 1, slots: [] } };
  const all = [r1, r2];

  const beforeCopper = r1.copper;
  const granted = [];
  const res = ra.doClaim(r1, all, 'level', {
    grant: (role, id, count) => granted.push([id, count]),
  });
  assert.equal(res.ok, true);
  assert.equal(r1.copper, beforeCopper + 500000, 'Rank #1 gets Top 1 copper reward');
  assert.ok(granted.length >= 2, 'Top 1 receives Long Thần Thạch & Bùa Cường Hóa');
  assert.equal(ra.doClaim(r1, all, 'level').ok, false, 'cannot claim same board twice in one day');

  // Simulate midnight rollover
  r1.rankAwards.day = '2020-01-01';
  assert.equal(ra.doClaim(r1, all, 'level').ok, true, 'claimable again on a new day');
});
