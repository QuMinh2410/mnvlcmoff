const { test } = require("node:test"), assert = require("node:assert/strict");
const { Grid } = require("../src/map/collision.cjs");
const { createWalkGuard, canStep } = require("../src/movement/walk-guard.cjs");
const { validate } = require("../src/network/codec.cjs");

// VMAP: "VMAP", version 1, pad, u16 w, u16 h, w*h cells (bit 1 = solid).
function grid(w, h, solid) {
  const b = Buffer.alloc(10 + w * h);
  b.write("VMAP"); b[4] = 1; b.writeUInt16BE(w, 6); b.writeUInt16BE(h, 8);
  for (const [x, y] of solid) b[10 + y * w + x] = 1;
  return new Grid(b);
}
// Same body the client's `ti` writes: start tile, step count, 4-bit directions (high nibble first), drunk flag.
const E = 3, SE = 4, S = 5, N = 1, NE = 2;
function walk(x, y, dirs) {
  const b = Buffer.alloc(6 + Math.ceil(dirs.length / 2));
  b.writeInt16BE(x); b.writeInt16BE(y, 2); b[4] = dirs.length;
  dirs.forEach((d, i) => { b[5 + (i >> 1)] |= i % 2 ? d : d << 4; });
  validate(10061, b);
  return b;
}
function setup() {
  // A wall at x = 5 for y 0..8, open at y = 9.
  const g = grid(10, 10, Array.from({ length: 9 }, (_, y) => [5, y]));
  const sent = [], ws = { role: { id: 7, scene: 1, x: 2, y: 2 } };
  const guard = createWalkGuard({ collision: { maps: new Map([[1, g]]) },
    send: (to, id, fn) => { const w = new (require("../src/network/codec.cjs").Writer)(); fn(w); sent.push({ to, id, b: w.bytes() }); } });
  return { g, ws, guard, sent };
}

test("client canStep: target must be open and diagonals may not cut a solid corner", () => {
  const g = grid(3, 3, [[1, 0]]);
  assert.equal(canStep(g, 0, 0, 0, 1), true);
  assert.equal(canStep(g, 0, 0, 1, 0), false, "into a wall");
  assert.equal(canStep(g, 0, 1, 1, 0), false, "onto a wall diagonally");
  assert.equal(canStep(g, 0, 0, 1, 1), false, "cuts the solid corner at (1,0)");
  assert.equal(canStep(g, 0, 1, 1, 2), true);
  assert.equal(canStep(g, 0, 0, 2, 0), false, "two tiles at once");
  assert.equal(canStep(g, 1, 0, 1, 1), true, "stepping off a solid tile is allowed, like the client");
});

test("a legit walk along walkable tiles moves the player, chunk by chunk", () => {
  const { ws, guard, sent } = setup();
  assert.deepEqual(guard.walk(ws, walk(2, 2, [E, E])), { x: 4, y: 2 });
  assert.deepEqual([ws.role.x, ws.role.y], [4, 2]);
  // The next chunk starts on the last tile of the previous one.
  assert.deepEqual(guard.walk(ws, walk(4, 2, [S, S, S, S, S, S, S])), { x: 4, y: 9 });
  // Through the gap in the wall.
  assert.deepEqual(guard.walk(ws, walk(4, 9, [E, E, NE])), { x: 7, y: 8 });
  assert.equal(sent.length, 0);
});

test("a new click mid-walk may start on a tile of the route already accepted", () => {
  const { ws, guard, sent } = setup();
  guard.walk(ws, walk(2, 2, [S, S, S, S]));              // server is at (2,6), the client still around (2,3)
  assert.deepEqual(guard.walk(ws, walk(2, 3, [E, E])), { x: 4, y: 3 });
  assert.equal(sent.length, 0);
  // Stop on a walked tile is fine too (haltRoute sends the tile it stands on).
  assert.equal(guard.stop(ws, 3, 3), true);
  assert.deepEqual([ws.role.x, ws.role.y], [3, 3]);
});

test("a step into a solid tile is rejected and the client is put back with S107", () => {
  const { ws, guard, sent } = setup();
  guard.walk(ws, walk(2, 2, [E, E]));
  assert.equal(guard.walk(ws, walk(4, 2, [E, E, E])), null);
  assert.deepEqual([ws.role.x, ws.role.y], [4, 2], "server position unchanged");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].id, 107);
  assert.equal(sent[0].b.readUInt32BE(0), 7);
  assert.deepEqual([sent[0].b.readInt16BE(4), sent[0].b.readInt16BE(6)], [4, 2]);
  // (4,8) -> (5,9) lands on an open tile but cuts the wall's corner at (5,8).
  ws.role.x = 4; ws.role.y = 9; ws.walkTrail = null;
  assert.equal(guard.walk(ws, walk(4, 9, [N, SE])), null);
  assert.deepEqual(guard.walk(ws, walk(4, 9, [E])), { x: 5, y: 9 }, "the orthogonal way round is fine");
});

test("a route or stop from a tile the player never reached is rejected", () => {
  const { ws, guard, sent } = setup();
  assert.equal(guard.walk(ws, walk(8, 8, [S])), null, "teleport across the wall");
  assert.equal(guard.stop(ws, 8, 8), false);
  assert.deepEqual([ws.role.x, ws.role.y], [2, 2]);
  assert.deepEqual(sent.map(p => p.id), [107, 107]);
});

test("knockback, jumps and teleports reset the trail: old route tiles stop counting", () => {
  const { ws, guard } = setup();
  guard.walk(ws, walk(2, 2, [E, E]));
  ws.role.x = 3; ws.role.y = 5;                          // moved by the server (knockback, landing, ...)
  assert.equal(guard.walk(ws, walk(3, 2, [S])), null);
  assert.deepEqual(guard.walk(ws, walk(3, 5, [S])), { x: 3, y: 6 }, "the new server tile is the anchor");
});

test("scenes without terrain keep the old bounds-only behaviour", () => {
  const sent = [], ws = { role: { id: 1, scene: 2, x: 0, y: 0 } };
  const guard = createWalkGuard({ collision: { maps: new Map() }, send: () => sent.push(1) });
  assert.deepEqual(guard.walk(ws, walk(5, 5, [E])), { x: 6, y: 5 });
  assert.equal(guard.stop(ws, 9, 9), true);
  assert.equal(sent.length, 0);
});
