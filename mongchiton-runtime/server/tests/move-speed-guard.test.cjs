const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Writer, validate } = require("../src/network/codec.cjs");
const { Grid } = require("../src/map/collision.cjs");
const { createWalkGuard } = require("../src/movement/walk-guard.cjs");
const { createSpeedGuard, CAPACITY_PX, TILE_PX } = require("../src/movement/move-speed-guard.cjs");

// Tiles starting at (x,y), n straight steps in direction [dx,dy].
function lineTiles(x, y, n, [dx, dy]) {
  const t = [[x, y]];
  for (let i = 0; i < n; i++) { x += dx; y += dy; t.push([x, y]); }
  return t;
}

test("ordinary paced walking is accepted at a normal move speed", () => {
  let t = 0;
  const guard = createSpeedGuard({ speed: () => 150, now: () => t }); // 150 px/s, the server base
  const ws = { role: { scene: 1 } };
  // 6 tiles/s orthogonal at 150 px/s: walking ~5 tiles then pausing ~1s is well within budget.
  for (let i = 0; i < 20; i++) {
    assert.equal(guard.charge(ws, lineTiles(i * 5, 0, 5, [1, 0])), true, "step " + i);
    t += 1000;
  }
});

test("a mounted (faster) player's ordinary walking is also accepted", () => {
  let t = 0;
  const guard = createSpeedGuard({ speed: () => 320, now: () => t }); // mount move-speed bonus
  const ws = { role: { scene: 1 } };
  for (let i = 0; i < 20; i++) {
    assert.equal(guard.charge(ws, lineTiles(0, i * 8, 8, [0, 1])), true);
    t += 800;
  }
});

test("an impossibly fast run (many tiles, no time passing) is rejected once the budget drains", () => {
  let t = 0;
  const guard = createSpeedGuard({ speed: () => 150, now: () => t });
  const ws = { role: { scene: 1 } };
  // A full 120-step diagonal chunk is ~4243 px; the bucket is one look-ahead window.
  const results = [];
  for (let i = 0; i < 6; i++) results.push(guard.charge(ws, lineTiles(0, 0, 120, [1, 1]))); // t never advances
  assert.equal(results[0], true, "first chunk fits the burst window");
  assert.ok(results.includes(false), "a sustained instant burst is rejected");
  // After enough real time passes, walking is allowed again (bucket refills).
  t += 60000;
  assert.equal(guard.charge(ws, lineTiles(0, 0, 10, [1, 0])), true);
});

test("a scene change refills the bucket (teleport is not penalised)", () => {
  let t = 0;
  const guard = createSpeedGuard({ speed: () => 150, now: () => t });
  const ws = { role: { scene: 1 } };
  while (guard.charge(ws, lineTiles(0, 0, 120, [1, 1]))) {} // drain scene 1
  assert.equal(guard.charge(ws, lineTiles(0, 0, 120, [1, 1])), false, "drained");
  ws.role.scene = 2; // transferred elsewhere
  assert.equal(guard.charge(ws, lineTiles(0, 0, 120, [1, 1])), true, "fresh scene starts full");
});

// --- integration with walk-guard: a rejected fast run is repositioned with S107 ---

function grid(w, h) {
  const b = Buffer.alloc(10 + w * h);
  b.write("VMAP"); b[4] = 1; b.writeUInt16BE(w, 6); b.writeUInt16BE(h, 8); // all open
  return new Grid(b);
}
function walkBody(x, y, dirs) {
  const b = Buffer.alloc(6 + Math.ceil(dirs.length / 2));
  b.writeInt16BE(x); b.writeInt16BE(y, 2); b[4] = dirs.length;
  dirs.forEach((d, i) => { b[5 + (i >> 1)] |= i % 2 ? d : d << 4; });
  validate(10061, b);
  return b;
}

test("walk-guard clamps a sustained fast run with an S107 reposition, but passes paced walking", () => {
  let t = 0;
  const sent = [];
  const g = grid(130, 130);
  const speedGuard = createSpeedGuard({ speed: () => 150, now: () => t });
  const guard = createWalkGuard({
    collision: { maps: new Map([[1, g]]) },
    send: (to, id, fn) => { const w = new Writer(); fn(w); sent.push({ to, id, b: w.bytes() }); },
    speedGuard,
  });
  const ws = { role: { id: 9, scene: 1, x: 0, y: 0 } };
  const E = 3; // east direction nibble (matches walk-guard.test)
  // Paced walking: 10 tiles east, then a second later another 10 — both accepted, no S107.
  assert.deepEqual(guard.walk(ws, walkBody(0, 0, Array(10).fill(E))), { x: 10, y: 0 });
  t += 1000;
  assert.deepEqual(guard.walk(ws, walkBody(10, 0, Array(10).fill(E))), { x: 20, y: 0 });
  assert.equal(sent.length, 0, "no reposition for legitimate walking");

  // Now hammer: many 120-tile chunks with no time passing. One eventually trips the guard.
  let rejected = false;
  for (let i = 0; i < 8 && !rejected; i++) {
    ws.role.x = 0; ws.role.y = 0; ws.walkTrail = null; // re-click from origin each time (still a valid start)
    if (guard.walk(ws, walkBody(0, 0, Array(120).fill(E))) === null) rejected = true;
  }
  assert.ok(rejected, "a sustained impossibly fast run is rejected");
  const s107 = sent.find((p) => p.id === 107);
  assert.ok(s107, "client is repositioned with S107");
  assert.equal(s107.b.readUInt32BE(0), 9);
});
