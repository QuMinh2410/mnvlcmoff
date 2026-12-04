# Phó bản (private dungeon) protocol

Read out of the original client, build `7c1bebf98598`. The opcodes come from the client's
`instance` module in `main.js`: the C→S table `qo` and the S→C table `bo`, with the body readers
`CU` / `EU` / `SU` / `LU`. The NPC menu that opens the list panel is `S320` (chunk
`chunk-2VQ6R7QO`, `pe`) carrying function `16` (`vU = 0x10`). All integers are big-endian
(`network/codec.cjs`); `str` is `u16 length` + UTF-8 bytes.

Server side lives in `server/src/gameplay/instances.cjs`; the catalog and every tunable number is
`server/data/instances.json`. The dungeon list offered to a client is filtered to the dungeons
whose every floor scene is actually loaded, so a chain that lives only in an optional scene layer
(e.g. Tàng Kinh Các, build `29ee050459b0`) disappears cleanly when the layer is absent.

## Place / scene model

The protocol scene id of a dungeon floor never changes — the client always sees, for example,
`20231`. Each private copy is a distinct **world place key** `<scene>#<run>` (`world.cjs`,
`entity.place`). Monsters, AOI, drops, damage and scene chat all compare place keys, so two parties
standing on the "same" floor scene never see each other. A normal scene keeps one shared copy keyed
by its scene id. Monsters inside a dungeon do not respawn.

## Client → server (`qo`)

| id | name | body | meaning |
|---|---|---|---|
| 650 | List | `i32 npcId` | open the dungeon list for the Truyền Tống NPC |
| 651 | Enter | `i32 npcId, i32 mapId, u8 mode, u8 muc` | request entry (`mapId` = chain's first floor; `mode` 1 thường / 3 Phó Bản Lệnh) |
| 652 | Reply | `i32 askId, u8` | party vote: 1 đồng ý / 2 từ chối |
| 654 | Portal | `i16 x, i16 y` | step onto a port announced in S678 (also accepted on core portal op 10051 while inside) |

## Server → client (`bo`)

| id | name | body |
|---|---|---|
| 670 | List | `i32 npcId, u8 n ×{ i32 id, i32 mapId, str name, str tag, u32 tagColor, u16 levelMin, u16 levelMax, u8 team, u8 rewardGrade, u16 entered, u16 max, u8 lenh, u8 flags, str openTime, str des, u8 n ×{ i32 id, i32 count, str name } }` |
| 671 | Ask | `i32 id, str name, u16 levelMin, u8 rewardGrade, u8 seconds, i32 leader, u8 head, str guild, u16 max, u8 n ×{ i32 id, str name, u16 level, u8 party, u8 status }` |
| 672 | Status | `i32 roleId, u8 status` (1 đồng ý / 2 từ chối / 3 chưa trả lời) |
| 673 | Countdown | `i32 askId, u8 seconds` |
| 674 | Fail | `str reason` |
| 675 | State (HUD) | `i32 id (0 = rời phó bản), str name, i32 elapsedMs, i32 lifeMs, u8 flags (1 dừng giờ, 4 đếm BOSS), u16 round, u16 rounds, i32 killed, i32 total, str goal, str hint` |
| 678 | Ports | `i32 sceneId, u8 n ×{ i32 id, i16 x, i16 y, str name, u8 flags (1 mở, 2 không tự vào) }` |

## Flow

1. Talk to NPC `1656` **Truyền Tống** (scene `20002` Tương Dương, at `(59,67)`): `C300` → `S320`
   with function `16`, which opens the list. `C650` → `S670` lists the catalog.
2. `C651` enters. Solo starts at once; a party raises an ask (`S671`), each member votes `C652`
   (`S672`), and on unanimous yes a `S673` countdown runs before the copy starts. A teammate already
   inside is dropped straight onto the floor the party has reached.
3. Inside, `S675` is the HUD (instance name, timer, floor `round/rounds`, killed/total) and `S678`
   announces the next-floor gate (flag `1` once the floor is clear). Clearing every non-guard monster
   on a floor opens its gate. Every catalogued floor has monsters: verified ones, or monsters borrowed
   from another floor (see [Borrowed floors](#borrowed-floors-local)). Only a floor that still ends up
   with none (terrain missing, no placeable ground) is clear on arrival, as a fallback.
4. `C654` on the open next-floor gate ports to the next floor; `C654` on the Tương Dương exit leaves.
   Clearing the final floor finishes the run: rewards are granted and the copy closes after
   `closeAfterClearSecs`. The timer, a disconnect, or leaving by another route (town revive, travel,
   admin) also tear the copy down; a role saved on a dungeon floor wakes up back at the entrance.

## Catalog schema (`server/data/instances.json`)

`npc`, `askSecs`, `countdownSecs`, `closeAfterClearSecs`, then `dungeons[]`. Each dungeon:

- `id` — list id (client stamps `2` for Thiên Quan; the rest are LOCAL ids ≥ 100).
- `name`, `des`, `openTime` — player-facing text.
- `floors` — the ordered floor scene ids (the chain). `floors[0]` is the `mapId` of `C651`.
- `next` **or** `nexts` — the enable:false next-floor gate read from `volamcm/scenes.json`. `next`
  is one `{x,y}` used on every floor (uniform); `nexts` is one `[x,y]` per floor (null on the last)
  for chains whose gate moves between floors. The exit back to Tương Dương is read per floor from
  the scene's own `trans`.
- `levelMin`, `daily`, `lifeMinutes`, `reward {exp,copper}` — LOCAL rules, no original table.
- `monsters` — source tag for the chain's spawns: `reference-pack` (volamcm `monster-points` +
  `monster-models`, through the verified `gameplay/monsters.cjs` pipeline) or `local-borrowed` (no
  floor of the chain has data in any source).
- `floorMonsters` — LOCAL: scene id → `{ source: "local-borrowed", from, rule }` for every floor the
  verified data leaves empty. See below.
- `ramp` — optional per-dungeon override of the shared `borrowRamp` (`0` turns it off).

Top level, next to `askSecs`: `borrowRamp { levelsPerFloor, hpPerFloor, countPerFloor, maxFloors }`
(`0` turns it off everywhere) and `borrowArea { minScale, maxScale }`.

## Borrowed floors (LOCAL)

By user decision, the floors that the dungeon pass left empty (`none-verified`) are filled with
monsters reused from another floor and gated exactly like verified floors. This relaxes the "no
monsters on a map without data" rule for these dungeon floors only. What stays verified: every
borrowed monster is a row the `gameplay/monsters.cjs` pipeline spawns on its source scene, so its
cfgId, name and model (and base level/HP) are observed data; the source's mix is copied type for
type, boss included. What is local: the choice of source, the counts, the positions and the ramp.

**Source** (`from`, `rule`), in this order:

1. `earlier-floor` — the nearest earlier floor of the same chain that holds monsters: verified, or
   itself filled from an earlier floor or another chain.
2. `nearest-floor` — no earlier floor has any, so the nearest floor of the chain with verified
   monsters. A floor filled this way copies a *later* floor, so the floors after it take the same
   source directly rather than chaining onto it (this is why Mê Cung 1–14 all point at floor 15).
3. `level-band` — the whole chain has no data, so a verified scene whose level band holds the
   chain's `levelMin`.

**Counts** — each type keeps the source's count, scaled by the ratio of walkable tiles (target ÷
source), clamped to `borrowArea` (×0.5 … ×2), at least one of each type.

**Placement** — the same local-walkable approach as `monsters.cjs`: a BFS with `canStep` over the
target floor's own VMAP, starting where players arrive, so every monster is on reachable, walkable
ground. Candidates are 3 tiles in from the edge, 5 clear of every portal, NPC and the next-floor
gate, 8 clear of the arrival point, and monsters stand at least 3 tiles apart, spread across the
component with the same co-prime stepping. Rows are tagged `placement: "local-borrowed"`,
`borrowedFrom`, `borrowedRoot`, `rampSteps`.

**Ramp** — `steps` counts the floors walked forward from an earlier source floor (summed along a
chain of borrowed floors; a later-floor or cross-chain source adds none), capped at `maxFloors`.
Per step: `+levelsPerFloor` levels (only when the source has a captured level > 0 — a source without
a grade keeps 0, so only its HP ramps), max HP `× (1 + hpPerFloor × steps)`, and `+countPerFloor`
of each type. Defaults: `+2` levels, `+10 %` HP, `+0` count, cap `10`. EXP/coin follow the ramped
level through the local `monsters.cjs` formula. cfgId, name and model never change.

| dungeon | floor | scene | from | rule | mix (per floor) | ramp steps |
|---|---|---|---|---|---|---|
| Doanh Trại | 3 | 20061 | 20110 (floor 2) | earlier-floor | 1× Thập Phu Vệ Sĩ #7307 | 1 |
| Doanh Trại | 5 | 20062 | 20111 (floor 4) | earlier-floor | 1× Thập Phu Tiên Phong #7311, 1× Thập Phu Trưởng #7312 | 1 |
| Doanh Trại | 9 | 20064 | 20113 (floor 8) | earlier-floor | 3× Pháp Sư Luyện Thú #7319 | 1 |
| Doanh Trại | 12 | 20115 | 20065 (floor 11) | earlier-floor | 1× Bách Vệ Sĩ #7327 | 1 |
| Doanh Trại | 15 | 20067 | 20116 (floor 14) | earlier-floor | 1× Sắc Tiên Phong #7337 | 1 |
| Doanh Trại | 17 | 20068 | 20117 (floor 16) | earlier-floor | 2× Bách Trưởng #7340, 2× Bách Cận Vệ #7339 | 1 |
| Doanh Trại | 19 | 20069 | 20118 (floor 18) | earlier-floor | 1× Dũng Sĩ Tiên Phong #7345 | 1 |
| Mê Cung | 1–14 | 20033, 20177–20189 | 20190 (floor 15) | nearest-floor | 40× Chuột Mê Cung #13033 | 0 |
| Mê Cung | 16 | 20191 | 20190 (floor 15) | earlier-floor | 40× Chuột Mê Cung #13033 | 1 |
| Tàng Kinh Các | 1 | 20231 | 20010 Chiến Trường | level-band | 2× each of Đao Binh #1440, Kỵ Binh #1450, Loạn Quân #1460, Thân Binh #1470, Phản Loạn Tín Sứ #1472, Phản Loạn Trinh Sát #1473 | 0 |
| Tàng Kinh Các | 2–7 | 20232–20237 | the floor before | earlier-floor | same 6 types, 2× each | 1–6 |
| Tàng Kinh Các | 8–10 | 20238–20240 | the floor before | earlier-floor | same 6 types, 3× each (larger floor) | 7–9 |

Tàng Kinh Các's source: Chiến Trường (`20010`, world.json `Cấp 52-58` / level `Cấp 50-60`) is the
verified scene whose band holds the chain's `levelMin` 50 (Tuyệt Tình Thác is 42–48, Thần Điêu Cốc
62–68). It is an ordinary-monster set with captured levels, whereas the dungeons in this band are
single bosses with millions of HP. With the default ramp its monsters go from level 52–58 on floor 1
to 70–76 and ×1.9 HP on floor 10.

## Wired dungeons

| id | name | floors | monster source |
|---|---|---|---|
| 2 | Thiên Quan | 20038–20050 (13) | observed / reference-pack per floor |
| 101–112 | boss dungeons (Xích Doanh … Hoa Sơn Lâm) | one floor each (20198…20211) | one verified boss per scene |
| 113 | Doanh Trại | 20060,20110,20061,…,20119 (20) | reference-pack (13 floors); the 7 floors without points borrow (LOCAL) |
| 114 | Mê Cung | 20033,20177,…,20191 (16) | reference-pack (only floor 15 / scene 20190); the other 15 floors borrow its Chuột Mê Cung (LOCAL) |
| 115 | Tàng Kinh Các | 20231–20240 (10) | local-borrowed — no monster data in any source; every floor borrows Chiến Trường's mix (LOCAL) |

Doanh Trại and Mê Cung come from the base build; Tàng Kinh Các's scenes and terrain come from the
`29ee050459b0` scene/map layer. Every floor of the three chains must be cleared to open its gate,
and clearing the final floor completes the run.

Not listed here, on purpose: scenes flagged `isFuben=false` in `world.json` even though their names
say "(Phó bản)" (e.g. `20203` Phỉ Địa, `20208` Tịnh Địa — normal field maps with a boss), and
`isFuben` scenes already served by other systems (`20197` Chiến trường liên server → `huashan.cjs`;
`20215` Vân Đài Trận, `20222` Thập Tự Trận → `arena.cjs`). Single-scene event/activity fubens with
no next-floor chain (Khu Liên Trảm, the various Trận formations, Thánh Thú Phong Ấn Trận, Vạn thú
tập kích, Luận Kiếm Đài, Viên Nguyệt, the Hoa Sơn scenes) and orphan/duplicate scenes with no portal
structure (Thiên Quan 14–20, the extra Doanh Trại duplicates) are not Truyền Tống phó bản chains and
are left alone rather than invented into dungeons. Mê Cung Thần Bí 1/2 (`20192`/`20193`) are alternate
entrances that feed into the main Mê Cung chain at `20185`, not independent dungeons, so they are not
listed separately.
