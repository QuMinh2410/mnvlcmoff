# Monster speech bubbles (mobtalk)

Monsters on every map show speech bubbles. About 30% of the bubbles are local lines (pool A); the
other 70% are the monster's original lines from the client's tables, mixed with general cheerful
lines (pool B). The lines live in `server/data/mobtalk-extra.json`, so they can be changed without
touching code.

## How the client shows a bubble (build 7c1bebf98598)

Read from the decoded string tables (`node server/scripts/decode-chunk.cjs <chunk>`):

| What | Where | Evidence |
| --- | --- | --- |
| Line table | `main.js` scene constructor | `this.mobTalks = new Map()`. `data/mobs.json` fills it: `for (id of Object.keys(talks)) mobTalks.set(Number(id), talks[id].map(i => says[i]))`. `data/mobtalk.json` adds `mobTalks.set(Number(id), lines.map(String))` only when `!mobTalks.has(Number(id))`. |
| Trigger | `chunk-RULH24N7.js` | `on(aL[b(0x467)] /* "MonsterSay" */, r => { id = r.u32(); idx = r.u8(); !r.bad && scene.mobSay(id, idx, nowMs) })`. |
| Packet id | `chunk-IHQ6HGSG.js` | Opcode table: `'Swing':0x338, 'MonsterSay':0x339`, so S825. Body: `u32 entityId, u8 index`. |
| Line choice | `main.js` `mobSay(id, idx, now)` | Looks up the entity, returns unless `kind === 3` (monster). Then `lines = mobTalks.get(entity.cfgId)`, `text = lines[idx - 1]`, and `text !== undefined && text !== '' && entity.say(text, now)`. |
| cfgId | S103 EntityEnter | The `i32 cfgId` that follows the name in the entity record (`gameplay.cjs` `spawn().write`). |
| Display | `chunk-VQU7IAVJ.js` `say(text, at, font, ms = Is)` | `Is = 0x1f40`, so a bubble lasts 8 s. The text is cut at the first newline (`sayText`, `sayAt`, `sayMs`, drawn by `drawTalk`). |

The client has no timer of its own. It never picks a line: the server chooses both the monster and
the line index. Before this change the server never sent S825, so no monster spoke.

Two details shape the design:

- For a cfgId listed in `mobs.json` `talks` (160 cfgIds), `mobtalk.json` is ignored.
- The index is a `u8` and 1-based, so an array can hold at most 255 entries. `''` entries in the
  original `says` are shown as nothing.

## What the server does

1. **Tables** (`server/src/mobtalk.cjs`, built once at startup).
   - It decrypts the mirrored `data/mobs.json` and `data/mobtalk.json` `.vres` files and rebuilds
     the client's `mobTalks` exactly as the client would. This is the original table.
   - It builds the merged `mobtalk.json`. Every cfgId with original lines gets an entry, and so does
     every cfgId the server can spawn on any map. That set is the union of:
     - `resolved-data/original-monsters.json` (observed rows);
     - `resolved-data/original-monster-spots.json` (catalog spots);
     - `resolved-data/volamcm/monster-points.json` with a valid model in `monster-models.json`
       (reference packs; these points also cover the newer build's scene layer).

     Dungeon floors spawn through the same `gameplay/monsters.cjs`. The test checks the result
     against `monsters.allSpawns()` on every scene that has terrain, base build and scene layer
     included.
   - Each array is weighted to the mix (see below).
   - The merged table is re-encrypted with the client's own resenc scheme
     (`server/src/assets/resenc.cjs`, the inverse of `server/scripts/client-data.cjs`). It uses the
     same key, kid, generation and ChaCha rounds as the shipped file, gzip, and a nonce derived from
     the content, so the bytes and the ETag stay the same across restarts. It is served at
     `v/7c1bebf98598/rese/1/4a/e141eb9735ebfd9e948009c3b722c4.vres`, the client's path for
     `data/mobtalk.json`.
   - `data/mobs.json` (`rese/1/20/1efc8c984f28d2fc5dca8f68733020.vres`) is served re-encrypted with
     `talks: {}`. Its `types` (elite/BOSS name prefixes) and `says` are unchanged. Without this, the
     160 cfgIds in `talks` would never see the merged lines.
   - Both files go through the static `/cdn` handler in `app.cjs`, next to the client-patch layer,
     with `Cache-Control: no-cache`, an ETag of the served bytes, and 304 on `If-None-Match`. The
     un-versioned `/cdn/rese/...` path resolves to the same file.
2. **Speech** (`server/src/gameplay/mob-speech.cjs`, run from a 500 ms timer in `app.cjs`). It sends
   S825 with indices into the table the client holds. The rates are local rules, because the original
   server's rate was never captured:
   - Each player gets a speech attempt every 5–10 s.
   - An attempt picks one random monster that is in the player's AOI, within 12 tiles (on screen),
     alive, has lines and is off cooldown. It then picks a uniform index over that monster's array,
     skipping `''`.
   - The packet goes to every observer of the monster that has not received a bubble in the last
     4 s. With 8 s bubbles, a player never has more than two bubbles on screen at once.
   - The monster then stays quiet for 25–45 s.

## Weighting construction

For one cfgId, let A be the distinct non-empty lines of `poolA`, and B the distinct non-empty lines
of (that cfgId's original lines, in the client's order, followed by `poolB`). Let s be `shareA`.

- If s ≤ 0 or A is empty, the array is B. If s ≥ 1 or B is empty, the array is A.
- Otherwise, every line of A appears rA times and every line of B appears rB times. Over all integers
  rA, rB ≥ 1 with total = rA·|A| + rB·|B| ≤ 255, take the smallest total whose share rA·|A| / total
  is within 0.01 of s. If no pair is within 0.01, take the pair with the smallest error, and then the
  smallest total.
- The copies are interleaved by error diffusion: position i (0-based) takes the next A copy when
  ⌊(i+1)·|A|·rA / total⌋ exceeds the number of A copies placed so far, otherwise the next B copy. A
  copies are never adjacent while they are under half of the array.

A uniform pick over the array, which is what the scheduler does, then yields pool A with probability
rA·|A| / total ≈ s. With the shipped file (7 pool A lines, 8 pool B lines, s = 0.3):

| Monster | B size | rA, rB | Array length | Pool A share |
| --- | --- | --- | --- | --- |
| no original lines | 8 | 1, 2 | 23 | 7/23 = 0.304 |
| guard 2457 (6 patrol lines) | 14 | 5, 6 | 119 | 35/119 = 0.294 |
| fox 1000 (5 lines) | 13 | 4, 5 | 93 | 28/93 = 0.301 |

213 cfgIds have lines, up from 3 in `mobtalk.json` (163 counting `mobs.json`). Every original line is
kept, including the guards' patrol lines, which stay in their 70% share.

## Editing the lines

Edit `server/data/mobtalk-extra.json` and restart the server:

- `poolA` holds the lines for the `shareA` share.
- `poolB` holds the cheerful lines mixed with each monster's own lines.
- `shareA` (0..1) sets the mix: 0.2 or 0.5 works as expected.

Keep each line on one line, because the client cuts at the first newline. `MOBTALK_FILE` points the
server at another copy of the file.

## Switches and failure

- `MOBTALK_EXTRA=0`, or `CLIENT_PATCHES=0`, serves both original `.vres` files byte for byte.
  Monsters then speak only their original lines (`mobs.json` and `mobtalk.json`, as the client
  resolves them).
- If the build fails, the server logs one `[mobtalk] ...` warning and serves both originals. Failure
  causes include a missing or wrong key in `server/config/resources.json`, a mirrored table that does
  not decrypt or parse (another build), a malformed content file, or a re-encryption that does not
  round-trip. Speech then uses the original table if it could be read, and is silent otherwise.

## Tests

`server/tests/mobtalk.test.cjs`:

- coverage of every spawnable cfgId, and that every original line is kept;
- the pool A share over 200,000 uniform picks, for cfgIds with and without original lines;
- the duplication construction;
- `shareA` 0.2 and 0.5;
- decryption of the served `.vres` with the reference decrypt in `client-data.cjs`;
- `MOBTALK_EXTRA=0` serving the original bytes;
- four failure modes falling back to the originals;
- the S825 scheduler: body layout, cooldown, range, player cap and `''` entries;
- a spawning HTTP test on ports 43010 and 43011 for the ETag, 304 and original bytes.
