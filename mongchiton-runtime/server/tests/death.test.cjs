const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const createDeath = require('../src/gameplay/death.cjs');

function fixture({ level = 10, slots = [] } = {}) {
  const sent = [], notices = [], transfers = [], timers = [];
  const ws = { readyState: 1, role: { id: 100001, level, scene: 20001, x: 85, y: 92, combat: { hp: 500, mp: 50 }, inventory: { slots } } };
  ws.entity = { id: ws.role.id, peer: ws };
  const death = createDeath({
    send: (peer, id, fn) => { const w = new Writer(); fn(w); sent.push({ peer, id, body: w.bytes() }); },
    world: { observers: () => [ws] },
    stats: () => ({ hp: 900, mp: 300 }),
    save: () => {},
    transfer: (peer, scene) => { transfers.push(scene); peer.role.scene = scene; return true; },
    landing: () => ({ x: 50, y: 60 }),
    refresh: () => {},
    notice: (peer, text) => notices.push(text),
    schedule: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    cancel: () => {},
  });
  return { ws, death, sent, notices, transfers, timers };
}

test('death sends the original revive prompt with countdown, rose count and free flag', () => {
  const { ws, death, sent, timers } = fixture({ level: 12, slots: [{ slot: 100, id: 1201, count: 3 }] });
  death.died(ws, { id: 10020001, name: 'Sói Hoang' });
  assert.equal(ws.role.combat.hp, 0);
  const prompt = sent.find(p => p.id === 0x32d).body;
  const nameLength = prompt.readUInt16BE(5);
  assert.equal(prompt.readUInt32BE(1), 10020001);
  assert.equal(prompt.toString('utf8', 7, 7 + nameLength), 'Sói Hoang');
  const rest = prompt.subarray(7 + nameLength);
  assert.deepEqual([rest[0], rest.readUInt16BE(1), rest[3]], [30, 3, 1]);
  assert.equal(timers[0].ms, 30000);
});

test('revive here below level 30 is free, restores HP and broadcasts S115', () => {
  const { ws, death, sent, transfers } = fixture({ level: 12 });
  death.died(ws, {});
  assert.equal(death.handle(ws, 0x321, Buffer.from([0])), true);
  assert.equal(ws.role.combat.hp, 900);
  const revive = sent.find(p => p.id === 115).body;
  assert.deepEqual([revive.readUInt32BE(0), revive.readInt16BE(4), revive.readInt16BE(6), revive.readInt32BE(8)], [100001, 85, 92, 900]);
  assert.deepEqual(transfers, []);
});

test('from level 30 reviving here consumes one rose, and without roses it is refused', () => {
  const withRose = fixture({ level: 45, slots: [{ slot: 100, id: 1201, count: 1 }, { slot: 101, id: 900001, count: 5 }] });
  withRose.death.died(withRose.ws, {});
  withRose.death.handle(withRose.ws, 0x321, Buffer.from([0]));
  assert.equal(withRose.ws.role.combat.hp, 900);
  assert.deepEqual(withRose.ws.role.inventory.slots.map(it => it.id), [900001]);

  const none = fixture({ level: 45 });
  none.death.died(none.ws, {});
  none.death.handle(none.ws, 0x321, Buffer.from([0]));
  assert.equal(none.ws.role.combat.hp, 0);
  assert.match(none.notices[0], /Hoa Hồng/);
});

test('return to town and the countdown both revive in Tương Dương', () => {
  const chosen = fixture();
  chosen.death.died(chosen.ws, {});
  chosen.death.handle(chosen.ws, 0x321, Buffer.from([1]));
  assert.deepEqual(chosen.transfers, [20002]);
  assert.equal(chosen.ws.role.combat.hp, 900);

  const idle = fixture();
  idle.death.died(idle.ws, {});
  idle.timers.at(-1).fn();
  assert.deepEqual(idle.transfers, [20002]);
  assert.equal(idle.ws.role.combat.hp, 900);
  assert.equal(idle.death.handle(idle.ws, 0x321, Buffer.from([1])), true);
  assert.deepEqual(idle.transfers, [20002]);
});

test('a character saved dead wakes up alive in town on login', () => {
  const { death } = fixture();
  const role = { level: 5, scene: 20005, x: 1, y: 1, combat: { hp: 0 } };
  death.login(role);
  assert.deepEqual([role.scene, role.x, role.y, role.combat.hp], [20002, 50, 60, 900]);
  const alive = { level: 5, scene: 20005, x: 1, y: 1, combat: { hp: 10 } };
  death.login(alive);
  assert.equal(alive.scene, 20005);
});
