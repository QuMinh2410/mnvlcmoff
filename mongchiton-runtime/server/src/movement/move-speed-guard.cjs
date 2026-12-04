// Server-side move-speed / rate check for the player's own walk packets (C10061).
//
// walk-guard.cjs already validates every STEP against the scene's collision map; it does not check how
// FAST the player crosses tiles, so a modified client could walk many tiles per second. This module
// bounds the walk rate to the player's server-known move speed and lets walk-guard reposition (S107)
// anything faster than a tolerance.
//
// Decoded from THIS client (build 7c1bebf98598):
//   - Tile size is 25 px (0x19): an entity's pixel position is tileX*0x19, tileY*0x19
//     (chunk-VQU7IAVJ stepPath: `this.px = aa*0x19`).
//   - An entity animates at `speed` PIXELS PER SECOND. stepPath consumes `speed*dt` pixels of the path
//     per frame and advances tile by tile (chunk-VQU7IAVJ); keyAhead buffers
//     `ceil(baseSpeed * Ul / 1000 / 25)` tiles with Ul = 0xfa = 250 ms (chunk-RULH24N7), which only
//     makes sense if baseSpeed is px/s over 25 px tiles. setSpeed assigns baseSpeed = speed = the
//     network value, so the server's movementSpeed() value IS the entity's px/s.
//   - The client sends route chunks AHEAD of the player: up to Qn = 0x78 = 120 tiles per Walk packet,
//     refilled once the player is within Xl = 0xa = 10 tiles of the end of what was sent
//     (chunk-RULH24N7 sendRouteChunk). So ~130 unwalked-but-sent tiles is normal and must be tolerated.
//
// Model: a per-player PIXEL token bucket. It refills at the player's server-known move speed (px/s,
// from movementSpeed, which already folds in mount move-speed and the slow status 53021) and is charged
// the Euclidean pixel length of each accepted route (25 px orthogonal, 25*sqrt2 diagonal). One full
// look-ahead window fits inside the bucket, so continuous legitimate walking (and a mounted player's
// faster walking) never trips it; a client that sends tiles faster than it could ever walk them drains
// the bucket and its next over-budget route is rejected (walk-guard snaps it back with S107).
//
// LOCAL tuning (not carried by the client): the burst capacity and the rate tolerance below.
const TILE_PX = 25; // decoded 0x19
const DIAG_PX = TILE_PX * Math.SQRT2;
const BURST_TILES = 150; // LOCAL: one 120-tile Walk chunk + the 10-tile refill buffer + margin
const CAPACITY_PX = BURST_TILES * DIAG_PX; // worst case all-diagonal look-ahead
const SPEED_TOLERANCE = 1.6; // LOCAL: absorb clock skew / lag bursts before rejecting
const MIN_SPEED = 1; // never divide the world by a zero/garbage speed

// Pixel length of one step between two adjacent tiles (walk-guard guarantees adjacency).
function stepPixels(ax, ay, bx, by) {
  return ax !== bx && ay !== by ? DIAG_PX : TILE_PX;
}

function createSpeedGuard({ speed, now = () => Date.now() } = {}) {
  function bucketOf(ws) {
    const scene = ws.role.scene;
    let b = ws.speedBucket;
    if (!b || b.scene !== scene) {
      // New socket or a scene change (transfer/portal): start full, do not penalise the fresh scene.
      b = ws.speedBucket = { px: CAPACITY_PX, at: now(), scene };
    }
    return b;
  }
  // tiles: [[x,y],...] starting at the route's first tile, as walk-guard.route(b) returns.
  // Returns true to accept, false when the route is faster than the player could move.
  function charge(ws, tiles) {
    if (!tiles || tiles.length < 2) return true;
    const rate = Math.max(MIN_SPEED, speed ? speed(ws) : MIN_SPEED) * SPEED_TOLERANCE;
    const b = bucketOf(ws);
    const t = now();
    b.px = Math.min(CAPACITY_PX, b.px + ((t - b.at) / 1000) * rate);
    b.at = t;
    let cost = 0;
    for (let i = 1; i < tiles.length; i++)
      cost += stepPixels(tiles[i - 1][0], tiles[i - 1][1], tiles[i][0], tiles[i][1]);
    if (cost > b.px) return false;
    b.px -= cost;
    return true;
  }
  // Jumps / teleports / knockback move the player server-side and must not be charged as walking.
  function reset(ws) {
    ws.speedBucket = null;
  }
  return { charge, reset, TILE_PX, DIAG_PX, CAPACITY_PX, BURST_TILES, SPEED_TOLERANCE };
}
module.exports = { createSpeedGuard, stepPixels, TILE_PX, DIAG_PX, CAPACITY_PX, BURST_TILES, SPEED_TOLERANCE };
