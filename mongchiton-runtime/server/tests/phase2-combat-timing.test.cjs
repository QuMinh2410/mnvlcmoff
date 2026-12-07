const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const timing = require('../src/combat/timing.cjs');
const { Writer } = require('../src/network/codec.cjs');
const { createPatcher } = require('../src/client-patches.cjs');

test('timing.hitDelay scales smoothly with attackSpeed between 40ms and 200ms', () => {
  assert.equal(timing.hitDelay({}), 200);
  assert.equal(timing.hitDelay({ attackSpeedBonus: 2000 }), 127);
  assert.equal(timing.hitDelay({ attackSpeedBonus: 10000 }), 40);
});

test('gameplay buffers near-ready C200 casts within CAST_BUFFER_MS and flushes on tick', () => {
  const packets = [];
  const ws = {
    ready: true,
    role: {
      id: 100001,
      party: 1,
      head: 10,
      level: 1,
      scene: 20001,
      x: 90,
      y: 94,
      attackSpeedBonus: 2000,
      known: { 50000: { level: 1, slot: 1 } },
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
  try {
    g.init(ws.role);
    g.dummy(ws);
    const cast = Buffer.alloc(8);
    cast.writeInt32BE(50000);
    cast.writeUInt32BE(500001, 4);

    // Put castUntil 50ms in the future (inside 80ms buffer window)
    ws.role.combat.castUntil = Date.now() + 50;
    g.handle(ws, 200, cast);
    assert.ok(ws.pendingCast, 'cast within 80ms window is buffered');
    assert.equal(packets.filter((p) => p.id === 214).length, 0, 'not fired before castUntil');

    // Advance past waitUntil and tick
    ws.role.combat.castUntil = Date.now() - 1;
    ws.pendingCast.until = Date.now() - 1;
    g.tick(ws);
    const casts = packets.filter((p) => p.id === 214);
    assert.equal(casts.length, 1, 'buffered cast executes cleanly on tick');
    assert.equal(ws.pendingCast, null, 'buffer cleared after execution');
    // Verify dynamic hitMs in S214 (4 bytes caster + 4 bytes skill + 1 byte n + 4 bytes victim + 2 bytes hitMs)
    const hitMs = casts[0].b.readUInt16BE(13);
    assert.equal(hitMs, timing.hitDelay(ws.role), 'S214 carries dynamic hitDelay');
  } finally {
    g.effects.close();
  }
});

test('client-patches applies combat-cast-sync and combat-anim-smooth cleanly to mirrored main.js', () => {
  const mainPath = path.resolve(__dirname, '../../client/cdn-mct.tepaylink.vn/h5/v/7c1bebf98598/src/main.js');
  const raw = fs.readFileSync(mainPath, 'utf8');
  const patcher = createPatcher({ enabled: true });
  const res = patcher.apply('v/7c1bebf98598/src/main.js', raw);
  assert.ok(res.applied.includes('combat-cast-sync'), 'combat-cast-sync applied');
  assert.ok(res.applied.includes('combat-anim-smooth'), 'combat-anim-smooth applied');
  assert.ok(res.text.includes('al7._hitMs=al9-al2'));
});
