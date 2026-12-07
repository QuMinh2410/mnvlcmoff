const { test } = require('node:test'),
  assert = require('node:assert/strict');
const create = require('../src/gameplay/weapon.cjs'),
  { Writer } = require('../src/network/codec.cjs');
const table = require('../../resolved-data/client-data/weapon.json');

const req = (...bytes) => Buffer.from(bytes);
const i32 = (op, value) => new Writer().u8(op).i32(value).bytes();

function setup(options = {}) {
  const packets = [];
  let saves = 0,
    nowValue = 1000,
    rolls = options.rolls ?? [];
  const role = {
    id: 7,
    name: 'Tiểu Hiệp',
    level: 80,
    copper: 10_000_000,
    zhenqi: { now: 1000, max: 1000 },
    inventory: { pages: 1, slots: (options.bag || []).map((it, i) => ({ slot: 100 + i, ...it })) },
  };
  const ws = { ready: true, role };
  const granted = [];
  const weapon = create({
    send: (target, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes(), ws: target });
    },
    save: () => saves++,
    inventory: {
      snapshot: () => {},
      grant: (r, id, count) => {
        granted.push({ id, count });
        return options.bagFull !== true;
      },
    },
    random: () => (rolls.length ? rolls.shift() : 0.999999),
    now: () => nowValue,
  });
  return {
    weapon,
    ws,
    role,
    packets,
    granted,
    saves: () => saves,
    tick: () => (nowValue += 2000),
    last: (id) => packets.filter((p) => p.id === id).at(-1),
    ids: () => packets.map((p) => p.id),
    reset: () => (packets.length = 0),
    setRolls: (next) => (rolls = next),
  };
}

const bagOf = (role, id) =>
  role.inventory.slots.filter((it) => it.id === id).reduce((n, it) => n + it.count, 0);

test('op 1 answers with the state packet of each subsystem plus the material bag', () => {
  const env = setup();
  env.weapon.handle(env.ws, 780, req(1));
  assert.deepEqual(env.ids(), [794, 781]);
  env.reset();
  env.weapon.handle(env.ws, 784, req(1));
  assert.deepEqual(env.ids(), [794, 785]);
  env.reset();
  env.weapon.handle(env.ws, 788, req(1));
  assert.deepEqual(env.ids(), [794, 789]);

  // login primes the feature flags before the three states, or the panel never opens
  env.reset();
  env.weapon.login(env.ws);
  assert.deepEqual(env.ids(), [795, 794, 781, 785, 789]);
  assert.deepEqual(env.last(795).b, Buffer.from([1, 1, 1]));

  // the role state is created in init, like mounts.init / meridian.init. Opening the ám khí tab
  // grants grade 1, because the original's Trưởng Lão quest is not enforced on this server.
  assert.deepEqual(env.role.weapon.hidden.id, 1);
  assert.deepEqual(env.role.weapon.bow.slots, [
    { item: 0, count: 0 },
    { item: 0, count: 0 },
  ]);
  assert.equal(env.role.weapon.xiao.id, 0);
  const restored = JSON.parse(JSON.stringify(env.role));
  assert.equal(create.init(restored).bow.slots.length, 2);
});

test('opening the ám khí tab grants grade 1 instead of waiting for a quest', () => {
  const env = setup();
  env.weapon.handle(env.ws, 780, req(1));
  const hidden = env.last(781).b;
  assert.equal(hidden[0], 1, 'have');
  assert.equal(hidden.readInt32BE(1), 1, 'grade 1');
  assert.equal(hidden.length, 30);
  // Only once: a grade already earned is never reset by reopening the panel.
  env.role.weapon.hidden.id = 9;
  env.weapon.handle(env.ws, 780, req(1));
  assert.equal(env.role.weapon.hidden.id, 9);
});

test('the captured level gate still applies, so ám khí stays unowned below level 14', () => {
  const env = setup();
  env.role.level = 13;
  env.role.weapon = undefined;
  env.weapon.handle(env.ws, 780, req(1));
  assert.equal(env.role.weapon.hidden.id, 0);
  assert.equal(env.last(781).b[0], 0, 'have');
});

test('empty state packets report "not owned" so the panel can stay closed', () => {
  const env = setup();
  env.weapon.handle(env.ws, 788, req(1));
  assert.equal(env.last(789).b[0], 0, 'id');
  assert.equal(env.last(789).b[11], 0, 'state 0 = chưa có ống tiêu');
  env.weapon.handle(env.ws, 784, req(1));
  assert.equal(env.last(785).b.readInt32BE(0), 0, 'bow id');
});

test('hidden weapon training spends Đá Ám Khí, auto-advances sub-levels, and stops at grade cap', () => {
  const row = table.hidden.find((r) => r.id === 9); // Grade 3 (ids 9..12)
  const env = setup({ bag: [{ id: 9105, count: 500 }] });
  env.weapon.grant(env.role, 'hidden', row.id);
  env.weapon.handle(env.ws, 780, req(3, 4));
  assert.equal(env.role.weapon.hidden.id, 9);
  assert.equal(env.role.weapon.hidden.progress, 4 * table.props.xiaoStonePoints);
  assert.equal(bagOf(env.role, 9105), 496);
  // S781 must report sub-level id (9) and grade max sub-level (12), not progress/mastery
  assert.equal(env.last(781).b.readInt32BE(9), 9, 'S781 level');
  assert.equal(env.last(781).b.readInt32BE(13), 12, 'S781 levelMax');
  assert.equal(env.last(781).b[29], 0, 'needUpgrade false while training');
  env.tick();
  // mode 2 is the panel's "dùng hết" button; it advances 9->10->11->12 and stops at grade cap
  env.weapon.handle(env.ws, 780, req(3, 2));
  assert.equal(env.role.weapon.hidden.id, 12, 'advanced to final sub-level of grade 3');
  assert.equal(env.role.weapon.hidden.progress, row.mastery);
  const totalStonesForGrade = (4 * row.mastery) / table.props.xiaoStonePoints;
  assert.equal(bagOf(env.role, 9105), 500 - totalStonesForGrade);
  assert.equal(env.last(781).b.readInt32BE(9), 12, 'S781 level === levelMax (< 28 enables Nâng cấp)');
  assert.equal(env.last(781).b.readInt32BE(13), 12, 'S781 levelMax');
  assert.equal(env.last(781).b[29], 1, 'needUpgrade');
  env.tick();
  env.reset();
  env.weapon.handle(env.ws, 780, req(3, 1));
  assert.equal(env.last(782).b[1], 2, 'refused once grade mastery is full');
  assert.equal(env.last(781).b[29], 1, 'needUpgrade');
});

test('hidden upgrade spends the row costs and keeps luck inside the captured bounds', () => {
  const row = table.hidden.find((r) => r.id === 12); // Final sub-level of Grade 3 -> upgrades to Grade 4 (id 13)
  const rule = create.luckRules.hidden(row);
  const env = setup({ bag: [{ id: row.upGoodsId, count: 1000 }] });
  env.weapon.grant(env.role, 'hidden', row.id);
  env.role.weapon.hidden.progress = row.mastery;

  // a failing attempt still pays, and luck grows by the row's upMinCnt
  env.setRolls([0.9999]);
  const copper = env.role.copper,
    zhenqi = env.role.zhenqi.now;
  env.weapon.handle(env.ws, 780, req(4, 0));
  assert.equal(env.role.copper, copper - row.upCopper);
  assert.equal(env.role.zhenqi.now, zhenqi - row.upZhenqi);
  assert.equal(bagOf(env.role, row.upGoodsId), 1000 - row.upGoodsCount);
  assert.equal(env.role.weapon.hidden.id, row.id, 'still the same grade');
  assert.equal(env.role.weapon.hidden.luck, row.upMinCnt);
  assert.equal(env.last(782).b[1], 0, 'status 0 = thất bại');
  assert.equal(env.last(782).b[2], 2, 'next 2 lets the panel retry');

  // luck is a capped bonus to upRate; it never exceeds the client's luck-bar maximum
  for (let i = 0; i < 40; i++) {
    env.tick();
    env.setRolls([0.9999]);
    env.weapon.handle(env.ws, 780, req(4, 0));
    assert.ok(env.role.weapon.hidden.luck <= rule.cap);
    assert.ok(rule.rate + env.role.weapon.hidden.luck <= 10000);
  }
  assert.equal(env.role.weapon.hidden.luck, rule.cap, 'luck saturates at upMaxCnt * 5');

  // a success advances to the next grade's first sub-level (id 13) and resets progress and luck
  env.tick();
  env.setRolls([0]);
  env.weapon.handle(env.ws, 780, req(4, 0));
  assert.equal(env.role.weapon.hidden.id, 13);
  assert.equal(env.role.weapon.hidden.progress, 0);
  assert.equal(env.role.weapon.hidden.luck, 0);
  assert.equal(env.last(782).b[1], 1);
  assert.equal(env.last(781).b.readInt32BE(9), 13, 'new grade sub-level');
  assert.equal(env.last(781).b.readInt32BE(13), 16, 'new grade levelMax');
  assert.equal(env.last(781).b[29], 0, 'needUpgrade cleared');

  // the last grade of the table has upRate 0 and cannot be pushed further
  env.weapon.grant(env.role, 'hidden', 28);
  env.role.weapon.hidden.progress = table.hidden.at(-1).mastery;
  env.tick();
  env.setRolls([0]);
  env.weapon.handle(env.ws, 780, req(4, 0));
  assert.equal(env.role.weapon.hidden.id, 28);
  assert.equal(env.last(782).b[1], 2);
});

test('an upgrade without the material is all-or-nothing', () => {
  const row = table.hidden.find((r) => r.id === 12);
  const env = setup({ bag: [{ id: row.upGoodsId, count: row.upGoodsCount - 1 }] });
  env.weapon.grant(env.role, 'hidden', row.id);
  env.role.weapon.hidden.progress = row.mastery;
  const copper = env.role.copper;
  env.setRolls([0]);
  env.weapon.handle(env.ws, 780, req(4, 0));
  assert.equal(env.role.copper, copper, 'copper untouched');
  assert.equal(bagOf(env.role, row.upGoodsId), row.upGoodsCount - 1);
  assert.equal(env.role.weapon.hidden.id, row.id);
  assert.equal(env.last(782).b[1], 2);
});

test('bow and flute upgrades use their own rate and luck columns', () => {
  const bow = table.bow.find((r) => r.id === 1),
    bowRule = create.luckRules.bow(bow);
  const env = setup({ bag: [{ id: bow.goodsId, count: 99 }, { id: 9142, count: 99 }] });
  env.weapon.grant(env.role, 'bow', bow.id);
  env.setRolls([0.9999]);
  env.weapon.handle(env.ws, 784, req(2, 0));
  assert.equal(env.role.weapon.bow.lucky, bow.upMin);
  assert.equal(bagOf(env.role, bow.goodsId), 99 - bow.goodsCount);
  for (let i = 0; i < 10; i++) {
    env.tick();
    env.setRolls([0.9999]);
    env.weapon.handle(env.ws, 784, req(2, 0));
    assert.ok(env.role.weapon.bow.lucky <= bowRule.cap);
  }
  assert.equal(env.role.weapon.bow.lucky, bow.upMax);
  env.tick();
  env.setRolls([0]);
  env.weapon.handle(env.ws, 784, req(2, 0));
  assert.equal(env.role.weapon.bow.id, 2);
  assert.equal(env.role.weapon.bow.lucky, 0);

  const xiao = table.dongxiao.find((r) => r.id === 1),
    xiaoRule = create.luckRules.xiao(xiao);
  env.weapon.grant(env.role, 'xiao', xiao.id);
  env.role.weapon.xiao.progress = xiao.mastery;
  env.tick();
  env.setRolls([0.9999]);
  env.weapon.handle(env.ws, 788, req(3, 0));
  assert.equal(env.role.weapon.xiao.luck, xiao.minLucky);
  assert.equal(bagOf(env.role, xiao.goodsId), 99 - xiao.goodsCount);
  assert.equal(env.role.weapon.xiao.progress, xiao.mastery, 'a failure keeps the mastery');
  env.tick();
  env.setRolls([0.9999]);
  env.weapon.handle(env.ws, 788, req(3, 0));
  assert.equal(env.role.weapon.xiao.luck, xiaoRule.cap);
  env.tick();
  env.setRolls([0]);
  env.weapon.handle(env.ws, 788, req(3, 0));
  assert.equal(env.role.weapon.xiao.id, 2);
  assert.equal(env.role.weapon.xiao.progress, 0);
  assert.equal(env.last(789).b[11], 1, 'state back to 1 = đang tu luyện');
});

test('equipping and unequipping all three, and the stat bonuses that follow', () => {
  const env = setup();
  // nothing owned: the equip request is refused
  env.weapon.handle(env.ws, 780, req(2, 1));
  assert.equal(env.role.weapon.hidden.use, false);
  assert.equal(env.last(782).b[1], 2);

  env.weapon.grant(env.role, 'hidden', 9);
  env.weapon.grant(env.role, 'bow', 3);
  env.weapon.grant(env.role, 'xiao', 5);
  env.weapon.handle(env.ws, 780, req(2, 1));
  env.weapon.handle(env.ws, 784, req(3, 1));
  env.weapon.handle(env.ws, 788, req(4, 1));
  assert.equal(env.role.weapon.hidden.use, true);
  assert.equal(env.role.weapon.bow.use, true);
  assert.equal(env.role.weapon.xiao.use, true);
  assert.equal(env.last(781).b[21], 1, 'use flag in S781');
  assert.equal(env.last(785).b[4], 1, 'use flag in S785');
  assert.equal(env.last(789).b[9], 1, 'use flag in S789');

  const bow = table.bow.find((r) => r.id === 3),
    xiao = table.dongxiao.find((r) => r.id === 5);
  const add = create.bonuses(env.role);
  assert.equal(add.atk, bow.atk + xiao.atk);
  assert.equal(add.hp, bow.hp + xiao.hp);
  assert.equal(add.mp, xiao.mp);

  env.weapon.handle(env.ws, 780, req(2, 0));
  env.weapon.handle(env.ws, 784, req(3, 0));
  env.weapon.handle(env.ws, 788, req(4, 0));
  assert.equal(env.role.weapon.hidden.use, false);
  assert.equal(env.role.weapon.bow.use, false);
  assert.equal(env.role.weapon.xiao.use, false);
  assert.deepEqual(create.bonuses(env.role), {
    atk: 0,
    def: 0,
    hp: 0,
    mp: 0,
    sp: 0,
    crit: 0,
    attackSpeed: 0,
    atkScale: 0,
    defScale: 0,
  });
});

test('arrows move between the bag and the two quiver slots', () => {
  const env = setup({ bag: [{ id: 31101, count: 7 }, { id: 31205, count: 3 }] });
  env.weapon.grant(env.role, 'bow', 3);

  env.weapon.handle(env.ws, 784, new Writer().u8(4).u8(1).i32(99999).bytes());
  assert.equal(env.last(786).b[1], 2, 'not an arrow');
  env.weapon.handle(env.ws, 784, new Writer().u8(4).u8(3).i32(31101).bytes());
  assert.equal(env.last(786).b[1], 2, 'only two quiver slots');

  env.tick();
  env.weapon.handle(env.ws, 784, new Writer().u8(4).u8(1).i32(31101).bytes());
  assert.deepEqual(env.role.weapon.bow.slots[0], { item: 31101, count: 7 });
  assert.equal(bagOf(env.role, 31101), 0);
  env.tick();
  env.weapon.handle(env.ws, 784, new Writer().u8(4).u8(1).i32(31205).bytes());
  assert.equal(env.last(786).b[1], 2, 'slot already loaded');
  env.tick();
  env.weapon.handle(env.ws, 784, new Writer().u8(4).u8(2).i32(31205).bytes());
  assert.deepEqual(env.role.weapon.bow.slots[1], { item: 31205, count: 3 });
  const state = env.last(785).b;
  assert.equal(state.readInt32BE(state.length - 16), 31101);
  assert.equal(state.readInt32BE(state.length - 8), 31205);

  env.tick();
  env.weapon.handle(env.ws, 784, req(5, 1));
  assert.deepEqual(env.role.weapon.bow.slots[0], { item: 0, count: 0 });
  assert.deepEqual(env.granted.at(-1), { id: 31101, count: 7 });
  env.tick();
  env.weapon.handle(env.ws, 784, req(5, 1));
  assert.equal(env.last(786).b[1], 2, 'slot already empty');
});

test('learning a tiễn thuật needs its bí kíp and respects the bow step limit', () => {
  const skill = table.bowSkills[0];
  const env = setup({ bag: [{ id: skill.id, count: 1 }] });
  env.weapon.grant(env.role, 'bow', 1);

  // step 1 allows no tiễn thuật at all (maxSkill 0 in the captured row)
  env.weapon.handle(env.ws, 784, i32(6, skill.id));
  assert.deepEqual(env.role.weapon.bow.books, []);
  assert.equal(env.last(786).b[1], 2);

  env.weapon.grant(env.role, 'bow', 3);
  env.tick();
  env.weapon.handle(env.ws, 784, i32(6, 999));
  assert.equal(env.last(786).b[1], 2, 'unknown skill');

  env.tick();
  env.weapon.handle(env.ws, 784, i32(6, skill.id));
  assert.deepEqual(env.role.weapon.bow.books, [skill.id]);
  assert.equal(bagOf(env.role, skill.id), 0, 'the bí kíp is consumed');

  // without the book the next one is refused, and the step 3 limit is one skill anyway
  env.tick();
  env.weapon.handle(env.ws, 784, i32(6, table.bowSkills[1].id));
  assert.deepEqual(env.role.weapon.bow.books, [skill.id]);
  assert.equal(env.last(786).b[1], 2);

  env.weapon.grant(env.role, 'bow', 7);
  env.tick();
  env.weapon.handle(env.ws, 784, i32(6, table.bowSkills[1].id));
  assert.deepEqual(env.role.weapon.bow.books, [skill.id], 'no bí kíp in the bag');
  assert.equal(env.last(786).b[1], 2);
  env.role.inventory.slots.push({ slot: 110, id: table.bowSkills[1].id, count: 1 });
  env.tick();
  env.weapon.handle(env.ws, 784, i32(6, table.bowSkills[1].id));
  assert.deepEqual(env.role.weapon.bow.books, [skill.id, table.bowSkills[1].id]);
});

test('op 100 (the original GM grant) is refused on all three subsystems', () => {
  const env = setup();
  for (const [request, result] of [
    [780, 782],
    [784, 786],
    [788, 790],
  ]) {
    env.reset();
    env.weapon.handle(env.ws, request, req(100));
    assert.equal(env.last(result).b[0], 100);
    assert.equal(env.last(result).b[1], 2, 'status 2 = từ chối');
    assert.ok(env.last(112), 'the player is told why');
  }
  assert.equal(env.role.weapon.hidden.id, 0);
  assert.equal(env.role.weapon.bow.id, 0);
  assert.equal(env.role.weapon.xiao.id, 0);
});

test('level gates come from the client (anqi 14, bow 60, xiao props.xiaoLevel)', () => {
  assert.deepEqual({ ...create.NEED_LEVEL }, { hidden: 14, bow: 60, xiao: table.props.xiaoLevel });
  const env = setup();
  env.role.level = 10;
  env.weapon.grant(env.role, 'hidden', 9);
  env.weapon.handle(env.ws, 780, req(2, 1));
  assert.equal(env.role.weapon.hidden.use, false);
  assert.equal(env.last(782).b[1], 2);
  // op 1 still answers, otherwise the panel closes itself
  env.reset();
  env.weapon.handle(env.ws, 780, req(1));
  assert.ok(env.last(781));
});

test('the hidden weapon proc uses the captured trigger chance, cooldown and target count', () => {
  const row = table.hidden.find((r) => r.id === 21);
  const env = setup();
  env.weapon.grant(env.role, 'hidden', row.id);
  env.role.weapon.hidden.use = true;
  // props.hiddenTriggerCount is per ten-thousand, so a roll above it never fires
  env.setRolls([0.9999]);
  assert.equal(env.weapon.fire(env.ws, 1000, [11, 12, 13, 14]), null);
  env.setRolls([0]);
  const shot = env.weapon.fire(env.ws, 1000, [11, 12, 13, 14]);
  assert.equal(shot.targets.length, row.attackTargets);
  assert.equal(shot.level, row.id);
  assert.deepEqual(shot.buffs, row.buffs);
  const fired = env.last(792).b;
  assert.equal(fired.readInt32BE(0), row.id);
  assert.equal(fired.readUInt32BE(4), env.role.id);
  assert.equal(fired[8], row.attackTargets);
  // still on cooldown
  env.setRolls([0]);
  assert.equal(env.weapon.fire(env.ws, 1000, [11]), null);
  env.tick();
  env.setRolls([0]);
  assert.ok(env.weapon.fire(env.ws, 1000, [11]));
  assert.equal(env.role.weapon.hidden.progress, 2, 'each proc adds +1 mastery');
  assert.equal(env.last(781).b.readInt32BE(5), 2, 'S781 progress updated live');
});

test('init normalizes legacy saved roles with full progress on non-final sub-levels', () => {
  const role = { id: 9, level: 80, weapon: { hidden: { id: 1, progress: 5000, luck: 0, use: true } } };
  create.init(role);
  assert.equal(role.weapon.hidden.id, 2, 'auto-advanced from sub-level 1 to 2');
  assert.equal(role.weapon.hidden.progress, 0);
  // Grade cap (id 4, progress 5000) stays ready for upgrade
  role.weapon.hidden.id = 4;
  role.weapon.hidden.progress = 5000;
  create.init(role);
  assert.equal(role.weapon.hidden.id, 4);
  assert.equal(role.weapon.hidden.progress, 5000);
});

test('malformed bodies throw so the socket is closed, and unknown ids are passed on', () => {
  const env = setup();
  assert.equal(env.weapon.handle(env.ws, 781, req(1)), false);
  assert.equal(env.weapon.handle(env.ws, 999, req(1)), false);
  assert.throws(() => env.weapon.handle(env.ws, 780, Buffer.alloc(0)), /length/);
  assert.throws(() => env.weapon.handle(env.ws, 780, req(2)), /length/);
  assert.throws(() => env.weapon.handle(env.ws, 784, req(4, 1)), /length/);
  assert.throws(() => env.weapon.handle(env.ws, 788, req(2, 0)), /length/);
  env.ws.ready = false;
  assert.equal(env.weapon.handle(env.ws, 780, req(1)), true);
});

test('inspecting another player answers the view packets', () => {
  const other = { id: 42, name: 'Khách', level: 80 };
  const packets = [];
  const weapon = create({
    send: (ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    save: () => {},
    roleById: (id) => (id === other.id ? other : null),
  });
  weapon.grant(other, 'hidden', 9);
  weapon.grant(other, 'xiao', 5);
  const ws = { ready: true, role: { id: 7, name: 'Tiểu Hiệp', level: 80 } };
  weapon.handle(ws, 780, i32(7, other.id));
  weapon.handle(ws, 784, i32(7, other.id));
  weapon.handle(ws, 788, i32(6, other.id));
  assert.deepEqual(
    packets.map((p) => p.id),
    [783, 787, 791],
  );
  assert.equal(packets[0].b.readUInt32BE(0), other.id);
  assert.equal(packets[0].b.readUInt16BE(4), Buffer.from(other.name).length);
  weapon.handle(ws, 780, i32(7, 99));
  assert.equal(packets.length, 3, 'an unknown role is ignored');
});

test('using a cung or ống tiêu item is how one is acquired', () => {
  const env = setup();
  const item = { id: table.bow[0].itemId, count: 1 };
  assert.equal(env.weapon.use(env.ws, { id: 900001, count: 1 }), false);
  assert.equal(env.weapon.use(env.ws, item), true);
  assert.equal(env.role.weapon.bow.id, table.bow[0].id);
  assert.equal(item.count, 0);
  const flute = { id: table.dongxiao[0].itemId, count: 1 };
  assert.equal(env.weapon.use(env.ws, flute), true);
  assert.equal(env.role.weapon.xiao.id, table.dongxiao[0].id);
});
