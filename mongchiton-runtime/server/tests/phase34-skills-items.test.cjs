const test = require('node:test');
const assert = require('node:assert/strict');
const growth = require('../src/gameplay/mount-growth.cjs');
const itemBuffs = require('../src/gameplay/item-buffs.cjs');
const createConsumables = require('../src/gameplay/consumables.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const { reward } = require('../src/gameplay/progression.cjs');

test('mount-growth folds all 27 passive mount skills (54001-54027) into values()', () => {
  const m = growth.prepare({ id: 1, horseId: 12111, dream: 0 });
  const baseVals = growth.values(m);
  m.skills.push(54004, 54027); // +25 ATK, +45 ATK & +20 Crit
  const boosted = growth.values(m);
  assert.equal(boosted[3] - baseVals[3], 70, 'ATK increases by 25 + 45');
  assert.equal(boosted[5] - baseVals[5], 20, 'Crit increases by 20');
});

test('item-buffs supports new Mall buff drugs (1102, 1103, 1216, 1217, 80000, 900003)', () => {
  const future = Date.now() + 60000;
  const r = { combat: { effects: { 1216: { until: future }, 1103: { until: future }, 1102: { until: future }, 80000: { until: future } } } };
  assert.equal(itemBuffs.expMultiplier(r), 5);
  assert.equal(itemBuffs.mountExpMultiplier(r), 2);
  assert.equal(itemBuffs.zhenqiMultiplier(r), 2);
  const s = itemBuffs.modify(r, { atk: 100, def: 100, hp: 1000, mp: 500, pp: 100, crit: 10, dodge: 10 });
  assert.equal(s.atk, 105, 'Võ Lâm Lệnh grants +5% ATK');
  assert.equal(s.def, 105, 'Võ Lâm Lệnh grants +5% DEF');
});

test('consumables handles 1017 Tẩy Tủy Đơn, 9101/9102 Búp Bê Chân Khí, 7003 Bó Hoa Hồng, 2001 Tu Đơn, and chests', () => {
  const notices = [];
  const inv = createInventory({
    send: () => {},
    save: () => {},
    stats: () => ({ hp: 1000, mp: 500, pp: 100 }),
    mana: () => 500,
    self: () => {},
    sheet: () => {},
  });
  const cons = createConsumables({
    send: (_ws, id, fn) => { if (id === 112) notices.push(fn); },
    save: () => {},
    inventory: inv,
    reward,
    self: () => {},
    sheet: () => {},
    state: () => {},
    random: () => 0,
  });
  const ws = {
    ready: true,
    role: {
      level: 1,
      exp: 0,
      copper: 0,
      points: [10, 5, 0, 0],
      free: 0,
      zhenqi: { now: 150000, max: 1000000 },
      inventory: {
        pages: 2,
        cooldown: 0,
        originalCatalogVersion: 2,
        slots: [
          { slot: 100, id: 1017, count: 1 },
          { slot: 101, id: 9101, count: 1 },
          { slot: 102, id: 7003, count: 1 },
          { slot: 103, id: 2001, count: 1 },
          { slot: 104, id: 3001, count: 1 },
        ],
      },
    },
  };
  // 1017 Tẩy Tủy Đơn
  assert.equal(cons.use(ws, ws.role.inventory.slots[0]), true);
  assert.equal(ws.role.free, 15);
  assert.deepEqual(ws.role.points, [0, 0, 0, 0]);

  // 9101 -> 9102 -> +100000 zhenqi
  assert.equal(cons.use(ws, ws.role.inventory.slots[1]), true);
  assert.equal(ws.role.zhenqi.now, 50000);
  const fullDoll = ws.role.inventory.slots.find((it) => it.id === 9102);
  assert.ok(fullDoll, 'granted 9102 Búp Bê Chân Khí (Đầy)');
  assert.equal(cons.use(ws, fullDoll), true);
  assert.equal(ws.role.zhenqi.now, 150000);

  // 7003 Bó Hoa Hồng
  assert.equal(cons.use(ws, ws.role.inventory.slots.find((it) => it.id === 7003)), true);
  assert.ok(ws.role.inventory.slots.some((it) => it.id === 1201), 'received Hoa Hồng Đỏ');

  // 2001 Sơ Tu Đơn (+10000 EXP)
  assert.equal(cons.use(ws, ws.role.inventory.slots.find((it) => it.id === 2001)), true);
  assert.ok(ws.role.level > 1, 'leveled up from Sơ Tu Đơn');

  // 3001 Rương Tứ Linh
  assert.equal(cons.use(ws, ws.role.inventory.slots.find((it) => it.id === 3001)), true);
  assert.equal(ws.role.copper, 5000, 'received chest copper');
});
