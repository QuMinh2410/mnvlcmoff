# Kiểm tra tốc độ di chuyển (move-speed guard)

## Problem

`walk-guard.cjs` validates every step of a Walk packet (C10061) against the scene's collision map, but
not timing: a modified client could send tiles far faster than its move speed allows. This adds a
server-side rate check on top, without touching the per-step collision validation.

Module: `server/src/movement/move-speed-guard.cjs`. `walk-guard.walk()` calls `speedGuard.charge(ws,
tiles)` after the collision check passes; a reject repositions the client with the S107 EntityPos that
walk-guard already uses. `app.cjs` builds the guard with
`speed: ws => gameplay.movementSpeed(ws)` (read lazily, so it sees mounts and the slow status).

## Decoded from the client (build 7c1bebf98598)

Decoded with `server/scripts/decode-chunk.cjs`; constants read from the raw chunks.

- **Tile size = 25 px** (`0x19`). `chunk-VQU7IAVJ.js` stepPath sets `this.px = tileX*0x19`,
  `this.py = tileY*0x19`.
- **An entity animates at `speed` pixels per second.** stepPath consumes `speed*dt` pixels of the path
  per frame, advancing tile by tile (`chunk-VQU7IAVJ.js`). `chunk-RULH24N7.js` `keyAhead` buffers
  `ceil(baseSpeed * Ul / 1000 / 25)` tiles with `Ul = 0xfa = 250` ms — only consistent if `baseSpeed`
  is px/s over 25 px tiles. `setSpeed(a7)` sets `baseSpeed = speed = a7` (the network value), and the
  Walk method is `entity.walk(path, baseSpeed, drunk)`, so the server's `movementSpeed()` value **is**
  the entity's px/s. (Client default before the server speaks: `speed = baseSpeed = 0xa0 = 160`.)
- **The client sends route chunks AHEAD of the player.** `chunk-RULH24N7.js` `sendRouteChunk` sends up
  to `Qn = 0x78 = 120` tiles per Walk packet (matches `b[4] <= 120` in `validate()`), and refills when
  the player's path index is within `Xl = 0xa = 10` tiles of the end. So ~130 unwalked-but-sent tiles is
  normal; the guard must tolerate that or it would reject ordinary play.

So one orthogonal tile is 25 px, one diagonal tile is `25*sqrt(2)` px, and the player may cover at most
`movementSpeed` pixels of path per real second.

## Model — pixel token bucket

Per player (`ws.speedBucket`), measured in pixels:

- **Refill rate** = `movementSpeed(ws) * SPEED_TOLERANCE` px/s (so mounts raise it and the slow status
  lowers it, automatically).
- **Capacity** = `BURST_TILES * 25*sqrt(2)` px — one full look-ahead window, so a legitimate burst of
  route chunks fits and never trips the guard.
- Each accepted route is **charged** its Euclidean pixel length (25 orthogonal, `25*sqrt(2)` diagonal per
  step). If the cost exceeds the current bucket, the route is rejected and walk-guard repositions the
  client (S107). The bucket refills full on a scene change (transfer/portal), so a fresh scene is not
  penalised.

Because `validate()` caps a single Walk at 120 steps (< capacity), **no single valid packet is ever
rejected on its own from a full bucket**; rejection only happens when a client *sustains* a send rate
faster than it could walk — i.e. a speed hack. After the initial look-ahead burst it is clamped to
`movementSpeed * SPEED_TOLERANCE`.

### LOCAL tuning (not carried by the client)

```
BURST_TILES    = 150   // one 120-tile chunk + the 10-tile refill buffer + margin
SPEED_TOLERANCE = 1.6  // absorb clock skew / lag bursts before rejecting
```

## Exempt

Jumps (819), teleports/portals and knockback move the player server-side and never go through
`walk-guard.walk()`, so they are never charged — exactly as walk-guard already drops its step trail for
those. Scenes with no terrain keep the old bounds-only behaviour (the guard runs only on the collision
path).
