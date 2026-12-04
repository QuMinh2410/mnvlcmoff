// Server-side check of the player's own steps (C3 Stop, C10061 Walk) against the scene's VMAP.
//
// What a legit client sends (chunk-RULH24N7.js, decoded):
//   - Walk 10061 (`ti`): i16 x, i16 y of the route tile the chunk starts on, u8 n (≤ 120), n 4-bit directions
//     (high nibble first, NW N NE E SE S SW W), then u8 drunk flag. `ti` throws on any non-adjacent pair,
//     so every step is one tile. Routes come from the client's own A* or key-walk (`keyPath`), both of which
//     only take steps its `Grid.canStep` allows: the target tile is not solid and a diagonal does not cut
//     a solid corner (chunk-JCWZ3BKM.js). The source tile is not checked.
//   - A long route goes out in chunks (`sendRouteChunk`): each starts on the last tile of the previous one,
//     which is where the server already put the player. A new click starts on the client's current tile,
//     which the client is still walking towards on a route it already sent, so it lies on an accepted path.
//   - Stop 3 (`haltHere`/`haltRoute`/`stopKeyWalk`): i16 x, i16 y, u8 dir, a tile of the current route.
// So a route is accepted when it starts on the server position or on a tile of a recently accepted route,
// and every step passes the client's own canStep. Anything else is answered with S107 EntityPos
// (u32 id, i16 x, i16 y, u8 dir), the client's forced reposition: it drops its route and snaps to the tile.
// Knockback, jumps and teleports move the player server-side; the trail is dropped when that happens.
const TRAIL = 360; // three full chunks of route tiles
const DX = [-1, 0, 1, 1, 1, 0, -1, -1], DY = [-1, -1, -1, 0, 1, 1, 1, 0];

function canStep(grid, x, y, nx, ny) {
  return Math.abs(nx - x) <= 1 && Math.abs(ny - y) <= 1 && (nx !== x || ny !== y) && !grid.solid(nx, ny)
    && (nx === x || ny === y || (!grid.solid(x, ny) && !grid.solid(nx, y)));
}
// Tiles of a Walk body, start included. Throws on a malformed body (validate() already checked it).
function route(b) {
  let x = b.readInt16BE(0), y = b.readInt16BE(2);
  const n = b[4], tiles = [[x, y]];
  for (let i = 0; i < n; i++) {
    const d = (b[5 + (i >> 1)] >> (i % 2 ? 0 : 4)) & 15;
    if (d > 7) throw Error("direction");
    x += DX[d]; y += DY[d]; tiles.push([x, y]);
  }
  return tiles;
}

function createWalkGuard({ collision, send, speedGuard }) {
  const key = (x, y) => x + "," + y;
  function trail(ws) {
    const r = ws.role, t = ws.walkTrail;
    // Anything other than walking (knockback, jump landing, teleport, scene change) breaks the chain.
    if (t && t.scene === r.scene && t.x === r.x && t.y === r.y) return t;
    return (ws.walkTrail = { scene: r.scene, x: r.x, y: r.y, tiles: [], set: new Map() });
  }
  function known(ws, x, y) {
    const r = ws.role;
    return (x === r.x && y === r.y) || trail(ws).set.has(key(x, y));
  }
  function remember(ws, tiles) {
    const t = trail(ws);
    for (const [x, y] of tiles) {
      const k = key(x, y);
      t.tiles.push(k); t.set.set(k, (t.set.get(k) || 0) + 1);
    }
    while (t.tiles.length > TRAIL) {
      const k = t.tiles.shift(), n = t.set.get(k) - 1;
      if (n) t.set.set(k, n); else t.set.delete(k);
    }
  }
  function settle(ws, x, y) { const t = trail(ws); ws.role.x = t.x = x; ws.role.y = t.y = y; }
  function correct(ws) {
    const r = ws.role;
    send(ws, 107, w => w.u32(r.id).i16(r.x).i16(r.y).u8(8)); // dir 8: keep the facing (client applies dir < 8 only)
  }
  // Returns the destination tile, or null after correcting the client.
  function walk(ws, b) {
    const grid = collision?.maps?.get(ws.role.scene), tiles = route(b);
    if (!grid) { const [x, y] = tiles[tiles.length - 1]; return { x, y }; } // no terrain: bounds only, as before
    const [sx, sy] = tiles[0];
    let ok = known(ws, sx, sy);
    for (let i = 1; ok && i < tiles.length; i++) ok = canStep(grid, tiles[i - 1][0], tiles[i - 1][1], tiles[i][0], tiles[i][1]);
    if (!ok) { correct(ws); return null; }
    // Timing/rate check (move-speed-guard.cjs): reject a route faster than the player's move speed.
    if (speedGuard && !speedGuard.charge(ws, tiles)) { correct(ws); return null; }
    remember(ws, tiles);
    const end = tiles[tiles.length - 1];
    settle(ws, end[0], end[1]);
    return { x: end[0], y: end[1] };
  }
  // Stop: the tile must be the server position or one already walked on an accepted route.
  function stop(ws, x, y) {
    if (!collision?.maps?.get(ws.role.scene)) return true;
    if (!known(ws, x, y)) { correct(ws); return false; }
    settle(ws, x, y);
    return true;
  }
  return { walk, stop, correct };
}
module.exports = { createWalkGuard, canStep, route };
