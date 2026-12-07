const test = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');

function setupBowCombat(arrowItem, arrowCount = 5, bowUse = true) {
  const packets = [];
  const ws = {
    ready: true,
    role: {
      id: 100001,
      party: 1,
      head: 10,
      level: 60,
      scene: 20001,
      x: 90,
      y: 94,
      known: { 50000: { level: 1, slot: 1 } },
      weapon: {
        hidden: { id: 0, use: false },
        bow: {
          id: 8,
          use: bowUse,
          visible: true,
          lucky: 0,
          books: [57001, 57002, 57003, 57004, 57005, 57006],
          slots: [{ item: arrowItem, count: arrowCount }, { item: 0, count: 0 }],
        },
        xiao: { id: 0, use: false },
      },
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
    world: {
      instances: new Map(),
      instance: () => ({ entities: new Map() }),
      add: () => {},
      observers: () => [ws],
    },
    collision: { maps: new Map() },
  });
  g.init(ws.role);
  g.dummy(ws);
  const cast = Buffer.alloc(8);
  cast.writeInt32BE(50000);
  cast.writeUInt32BE(500001, 4);
  return { g, ws, packets, cast };
}

test('equipped bow with Liên Châu Tiễn (31101) fires S793 100% of the time, deals 3 burst hits, and consumes 1 arrow', () => {
  const { g, ws, packets, cast } = setupBowCombat(31101, 5, true);
  try {
    g.handle(ws, 200, cast);
    const s793 = packets.filter((p) => p.id === 793);
    assert.equal(s793.length, 1, 'S793 bowFire emitted at 100% chance');
    assert.equal(s793[0].b[0], 3, 'kind = 3 (entity target)');
    assert.equal(s793[0].b.readInt32BE(1), 57001, 'skill = 57001 Liên Châu Tiễn');
    assert.equal(s793[0].b.readUInt32BE(9), 500001, 'target = 500001');
    assert.equal(ws.role.weapon.bow.slots[0].count, 4, 'consumed 1 arrow');
    assert.ok(packets.some((p) => p.id === 785), 'bow state S785 pushed to update quiver');
    const bowHits = packets.filter((p) => p.id === 109 && p.b.readInt32BE(17) === 57001);
    assert.equal(bowHits.length, 3, 'Liên Châu Tiễn deals 3 consecutive arrow hits');
  } finally {
    g.effects.close();
  }
});

test('Liệt Hỏa Tiễn (31105) fires 57005 and applies burn DoT effect', () => {
  const { g, ws, packets, cast } = setupBowCombat(31105, 5, true);
  try {
    g.handle(ws, 200, cast);
    const s793 = packets.find((p) => p.id === 793);
    assert.ok(s793, 'S793 emitted');
    assert.equal(s793.b.readInt32BE(1), 57005, 'skill = 57005 Liệt Hỏa Tiễn');
    const burnApplied = packets.some((p) => p.id === 611 && p.b.readInt32BE(4) === 57005);
    assert.ok(burnApplied, 'burn debuff 57005 applied via S611');
  } finally {
    g.effects.close();
  }
});

test('Trầm Thụy Tiễn (31106) puts target to sleep and next hit wakes target without wake-up damage', () => {
  const { g, ws, packets, cast } = setupBowCombat(31106, 5, true);
  try {
    g.handle(ws, 200, cast);
    const sleepApplied = packets.some((p) => p.id === 611 && p.b.readInt32BE(4) === 57006);
    assert.ok(sleepApplied, 'sleep debuff 57006 applied');

    // Next normal hit wakes target without dealing basic-attack damage
    ws.role.combat.castUntil = 0;
    ws.role.combat.cooldowns = {};
    ws.role.weapon.bow.use = false; // disable bow on wake-up hit to isolate wake-up damage
    const beforeBasicHits = packets.filter((p) => p.id === 109 && p.b.readInt32BE(17) === 50000).length;
    g.handle(ws, 200, cast);
    const afterBasicHits = packets.filter((p) => p.id === 109 && p.b.readInt32BE(17) === 50000).length;
    assert.equal(afterBasicHits, beforeBasicHits, 'wake-up hit deals 0 damage');
    assert.ok(packets.some((p) => p.id === 612 && p.b.readInt32BE(4) === 57006), 'sleep 57006 removed on wake-up');
  } finally {
    g.effects.close();
  }
});

test('unequipped bow (use=false) does not fire S793 or consume arrows', () => {
  const { g, ws, packets, cast } = setupBowCombat(31101, 5, false);
  try {
    g.handle(ws, 200, cast);
    assert.equal(packets.filter((p) => p.id === 793).length, 0);
    assert.equal(ws.role.weapon.bow.slots[0].count, 5);
  } finally {
    g.effects.close();
  }
});
