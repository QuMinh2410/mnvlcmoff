const test = require('node:test');
const assert = require('node:assert/strict');
const { ACTIONS } = require('../src/admin/actions.cjs');
const createConsumables = require('../src/gameplay/consumables.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const { reward } = require('../src/gameplay/progression.cjs');
const itemBuffs = require('../src/gameplay/item-buffs.cjs');

test('admin stats & progression actions mutate all character combat stats, prestige, PK mode, dantian, jingjie, weapon', () => {
  const role = {
    id: 1,
    name: 'TestHero',
    party: 1,
    level: 50,
    points: [0, 0, 0, 0],
    free: 10,
    zhenqi: { now: 1000, max: 1000000 },
    combat: { hp: 100, mp: 50, pp: 10, cooldowns: {}, castUntil: 0 },
  };
  const msg = ACTIONS.stats.run(role, {
    hp: 5000, mp: 2000, pp: 100, atk: 800, def: 400, crit: 120, dodge: 90,
    attackSpeedBonus: 1500, moveSpeed: 80, zhenqiMax: 5000000,
    pkMode: 3, pveBestCombo: 999, siege: 1200, arena: 800, restore: true,
  });
  assert.match(msg, /Đã cập nhật/);
  assert.deepEqual(role.adminStats, { hp: 5000, mp: 2000, pp: 100, atk: 800, def: 400, crit: 120, dodge: 90, moveSpeed: 80 });
  assert.equal(role.attackSpeedBonus, 1500);
  assert.equal(role.zhenqi.max, 5000000);
  assert.equal(role.pkMode, 3);
  assert.equal(role.pveBestCombo, 999);
  assert.equal(role.prestige.siege, 1200);
  assert.equal(role.prestige.arena, 800);
  assert.equal(role.combat.hp, undefined, 'restore clears current hp so stats() refills it');

  // Reset bonus stats
  ACTIONS.stats.run(role, { reset: true });
  assert.equal(role.adminStats, undefined);
  assert.equal(role.attackSpeedBonus, 0);

  // Progression: dantian, jingjie, weapon
  const pMsg = ACTIONS.progression.run(role, {
    dantianLevel: 6, jingjieLevel: 9, weilie: true,
    hiddenId: 12, hiddenUse: true, bowId: 8, bowUse: true, xiaoId: 10, xiaoUse: true,
  });
  assert.match(pMsg, /Đan Điền/);
  assert.equal(role.dantian.level, 6);
  assert.equal(role.jingjie.level, 9);
  assert.equal(role.jingjie.weilie, true);
  assert.equal(role.weapon.hidden.id, 12);
  assert.equal(role.weapon.hidden.use, true);
  assert.equal(role.weapon.bow.id, 8);
  assert.equal(role.weapon.bow.use, true);
  assert.equal(role.weapon.xiao.id, 10);
  assert.equal(role.weapon.xiao.use, true);
});

test('expanded consumables handle 1012 Loa Nhỏ, 1014 Thưởng Phạt Lệnh, 2031 Lệnh Bang, 9214/9546 Thần Đơn, 30403, kind 11 & kind 27', () => {
  const notices = [];
  const inv = createInventory({
    send: () => {}, save: () => {}, stats: () => ({ hp: 2000, mp: 1000, pp: 200 }),
    mana: () => 500, self: () => {}, sheet: () => {},
  });
  const role = {
    id: 10, name: 'Hiệp Khách', level: 20, exp: 0, copper: 0,
    zhenqi: { now: 0, max: 1000000 },
    combat: { hp: 200, mp: 100, pp: 20 },
    tasks: { active: { 4010: { counts: [0] } }, completed: {} },
    guildData: { id: 10, name: 'Thiên Địa', copper: 0, members: [{ id: 10, rank: 1, gong: 0 }] },
    dantian: { level: 1, zhufu: 0, learned: 0 },
    mounts: { list: [{ id: 1, horseId: 12111, grade: 1, exp: 0 }] },
    inventory: {
      pages: 2, cooldown: 0, originalCatalogVersion: 2,
      slots: [
        { slot: 100, id: 1012, count: 1 },
        { slot: 101, id: 1014, count: 1 },
        { slot: 102, id: 2031, count: 1 },
        { slot: 103, id: 9214, count: 1 },
        { slot: 104, id: 9546, count: 1 },
        { slot: 105, id: 30403, count: 1 },
        { slot: 106, id: 7006, count: 1 },  // kind 11 Đại Hồng Bao
        { slot: 107, id: 30501, count: 1 }, // kind 27 Nhung Hươu
      ],
    },
  };
  const ws = { ready: true, role, entity: { id: 10 } };
  let removedEffects = [];
  const cons = createConsumables({
    send: (_ws, id, fn) => { if (id === 112) notices.push(fn); },
    save: () => {}, inventory: inv, reward, self: () => {}, sheet: () => {}, state: () => {},
    clients: new Set([ws]),
    roles: () => [role],
    stats: () => ({ hp: 2000, mp: 1000, pp: 200 }),
    effects: { remove: (_e, id) => removedEffects.push(id) },
    random: () => 0,
  });

  // 1012 Loa Nhỏ
  assert.equal(cons.use(ws, role.inventory.slots[0]), true);
  // 1014 Thưởng Phạt Lệnh
  assert.equal(cons.use(ws, role.inventory.slots[1]), true);
  assert.equal(role.tasks.active[4010].counts[0], 1);
  // 2031 Thanh Long Lệnh
  assert.equal(cons.use(ws, role.inventory.slots[2]), true);
  assert.equal(role.guildData.members[0].gong, 100);
  assert.equal(role.guildData.copper, 10000);
  // 9214 Thú Cưỡi Thần Đơn
  assert.equal(cons.use(ws, role.inventory.slots[3]), true);
  assert.ok(role.mounts.list[0].grade > 1 || role.mounts.list[0].exp > 0);
  // 9546 Đan Điền Thần Đơn (Cao)
  assert.equal(cons.use(ws, role.inventory.slots[4]), true);
  assert.equal(role.zhenqi.now, 150000);
  assert.equal(role.dantian.zhufu, 50);
  // 30403 Hắc Ngọc Đoạn Tục Cao
  assert.equal(cons.use(ws, role.inventory.slots[5]), true);
  assert.equal(role.combat.hp, 2000);
  assert.deepEqual(removedEffects, [53012, 5001, 5006]);
  // kind 11 Đại Hồng Bao (7006)
  assert.equal(cons.use(ws, role.inventory.slots.find((it) => it.id === 7006)), true);
  assert.equal(role.copper, 5000);
  // kind 27 Nhung Hươu (30501)
  role.combat.hp = 1000;
  assert.equal(cons.use(ws, role.inventory.slots.find((it) => it.id === 30501)), true);
  assert.equal(role.combat.hp, 1500);

  // 1015 Bùa Bế Quan multiplier
  assert.equal(itemBuffs.biguanMultiplier({ combat: { effects: { 1015: { until: Date.now() + 60000 } } } }), 2);
});
