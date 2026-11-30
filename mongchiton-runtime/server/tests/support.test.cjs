const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { Writer } = require("../src/network/codec.cjs");
test("support produces real stats/healing and never damages the dummy", () => {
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
      known: { 52008: { level: 10, slot: 0 }, 52006: { level: 1, slot: 0 } },
    },
  };
  const game = require("../src/gameplay/gameplay.cjs")({
    send: (peer, id, fn) => {
      let w = new Writer();
      fn(w);
      packets.push({ id, b: w.bytes() });
    },
    clients: new Set([ws]),
    save: () => {},
    world: { observers: () => [ws] },
  });
  game.init(ws.role);
  let cast = Buffer.alloc(8);
  cast.writeInt32BE(52008);
  cast.writeUInt32BE(ws.role.id, 4);
  game.handle(ws, 200, cast);
  assert.ok(ws.role.combat.buffs[52008].until > Date.now());
  assert.ok(packets.some((p) => p.id === 113 && p.b.readInt32BE(26) > 50));
  assert.equal(
    packets.some((p) => p.id === 109 || p.id === 110),
    false,
  );
  const count = packets.length;
  game.handle(ws, 200, cast);
  assert.equal(packets.length, count, "cooldown prevents duplicate cast");
  ws.role.combat.castUntil = 0;
  ws.role.combat.hp = 500;
  cast.writeInt32BE(52006);
  game.handle(ws, 200, cast);
  assert.equal(ws.role.combat.hp, 510);
  assert.ok(packets.some((p) => p.id === 113 && p.b.readInt32BE(18) === 510));
  ws.role.combat.buffs[52008].until = 0;
  game.tick(ws);
  assert.equal(ws.role.combat.buffs[52008], undefined);
  assert.equal(
    packets
      .filter((p) => p.id === 113)
      .at(-1)
      .b.readInt32BE(26),
    50,
  );
});
