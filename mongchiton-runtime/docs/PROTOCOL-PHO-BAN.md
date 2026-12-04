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
   on a floor opens its gate; a floor the verified data leaves empty is already clear on arrival.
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
- `monsters` — source tag for the floors' spawns (all from the verified `gameplay/monsters.cjs`
  pipeline): `reference-pack` (volamcm `monster-points` + `monster-models`; some floors have no
  points and stay empty-but-traversable) or `none-verified` (no monster data in any source — the
  chain is enterable, traversable and exitable only).

## Wired dungeons

| id | name | floors | monster source |
|---|---|---|---|
| 2 | Thiên Quan | 20038–20050 (13) | observed / reference-pack per floor |
| 101–112 | boss dungeons (Xích Doanh … Hoa Sơn Lâm) | one floor each (20198…20211) | one verified boss per scene |
| 113 | Doanh Trại | 20060,20110,20061,…,20119 (20) | reference-pack (13 floors); 7 floors have no points and are empty |
| 114 | Mê Cung | 20033,20177,…,20191 (16) | reference-pack (only floor 15 / scene 20190); the other 15 floors are empty |
| 115 | Tàng Kinh Các | 20231–20240 (10) | none-verified — no monster data in any source; every floor is empty |

Doanh Trại and Mê Cung come from the base build; Tàng Kinh Các's scenes and terrain come from the
`29ee050459b0` scene/map layer. An empty floor opens its gate on arrival and, if it is the final
floor, completes the run, so the data-less Tàng Kinh Các still finishes.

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
