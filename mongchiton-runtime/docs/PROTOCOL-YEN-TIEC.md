# Yến tiệc protocol (Tiệc cưới / the wedding banquet)

Read out of the original client, build `7c1bebf98598`. The `{name:"feast"}` store in `src/main.js`
drives the "Tiệc cưới" tab and its gift / dine panels (`src/m-tiec-cuoi-EBC3B7P6.js`, give-panel
chunk `src/chunk-OMLPMDBO.js`). The three reply readers (`y` gifts, `v` view, `N` list) are in
`src/chunk-HTKXDDLM.js`. All integers big-endian; `str` is `u16 len` + UTF-8. Server module:
`server/src/gameplay/feast.cjs`. Balance table: `resolved-data/client-data/feast.json` (scene
**20002**, three banquet types with `minCopper`, `tableIds` 21001-21003). This is the banquet the
`docs/PROTOCOL-KET-HON.md` "out of scope" note pointed at; `wedding.cjs` already makes the spouse and
the couple skills exist.

## Client → server

| id | hex | body | meaning |
|---|---|---|---|
| **1160** | `0x488` | `u8 tier` | give a standard lì xì of that tier (1/2/3) to the banquet you are attending |
| **1161** | `0x489` | `u8 op` | request the gift (hồng bao) list (`requestGifts` sends `op 1`) |
| **1162** | `0x48a` | `i32 a` · `i32 b` | interact: `(0, entityId)` sit / eat at a table; `(weddingId, -1)` open a banquet from the list |
| **1166** | `0x48e` | `u8 page` | page through the banquet list (`show` sends page 1) |
| **1167** | `0x48f` | `i32 skillId` | cast a couple skill (`game.coupleSkill.ids = [6003, 6004]`) |

## Server → client

| id | hex | reader | body |
|---|---|---|---|
| **1175** | `0x497` | — | `u8 kind` · `i32 arg1` · `u8 type` · `u8 channel` — kind 0 a new-wedding announcement, kind 1 an unclaimed-gift reminder |
| **1176** | `0x498` | `y` | `str name` · `i32 count` · `f64 sum` · `f64 mine` · `u8 page` · `u8 pages` · `u8 n` · n × (`i32 id`, `str name`, `u16 level`, `u8 online`, `f64 copper`) |
| **1177** | `0x499` | `v` | `i32 feastId` · `u8 type` · `i32 tableId` · `str name` · `u8 gave` · `i32 sceneId` · `i16 x` · `i16 y` · `i16 dis` · `i32 left` · `f64 exp` · `i32 zhenqi` · `i32 gifts` · `i32 minCopper` |
| **1178** | `0x49a` | `N` | `u8 page` · `u8 pages` · `u8 n` · n × (`i32 id`, `u8 type`, `f64 start`, `u8 state`, `str groom`, `str bride`, `u8 channel`) |
| **1179** | `0x49b` | — | `i32 skillId` · `u32 ms` — couple-skill cooldown |

The client's `1177` handler walks to `(x,y)` in `sceneId` and then shows the give panel when
`!gave`, or the dine panel when `gave && tableId > 0`; when `tableId === -1` or `sceneId` differs it
shows the panel directly. Eating a serving goes back through `1162 (0, tableEntityId)`; there is no
separate eat opcode.

## What is implemented vs skipped

The full event is a **scheduled multiplayer** feature: weddings are held on fixed days/channels,
banquet tables spawn as NPC entities in scene 20002, and the lì xì pool is shared by the couple. This
server has no event scheduler and no banquet-table entities, so `feast.cjs` implements the subset the
client can drive here:

- **Couple-skill cast (1167 → 1179)** — full. Validates the skill is a learned couple skill
  (`wedding.coupleSkills`), throttles with a LOCAL cooldown, answers with `1179`. This is the packet
  the `gameplay.cjs` stub for 6003/6004 was waiting on.
- **Banquet list (1166 → 1178)** and **gift list (1161 → 1176)** — serve the active banquets and the
  player's claimable lì xì rows at the readers' sizes.
- **Host + give + dine (1162/1160 → 1177/1175)** — a married player holds a standing banquet with
  `feast.host(ws, type)` (module API + admin); the **list → open → give → dine** flow then runs over
  the real packets: giving a lì xì marks `gave` and funds the couple's claimable pool; dining grants
  EXP + chân khí per serving.
- **Login reminder (1175 kind 1)** when the couple has an unclaimed lì xì.

**Skipped (documented, not faked):** the scheduled-wedding calendar, the in-world banquet-table NPC
entities in scene 20002 (so the "walk to the table and click" path), and the new-wedding announcement
(1175 kind 0), which depends on that calendar. None of these have a client packet the player can send
without the server event first, so nothing is invented for them.

## LOCAL rules (`server/data/feast-rules.json`)

- `giftCopper` {1:100000, 2:250000, 3:1000000} and `hostCopper` {1:2.5M, 2:5M, 3:10M} are the
  amounts the **captured panel text** states (10/25/100 vạn lì xì; 250/500/1000 vạn to hold —
  1 vạn = 10,000 đồng), not invented.
- `dine.expPerServing` / `zhenqiPerServing` per type, `servingsPerDay` (UTC+7), `cooldownMs` and
  `coupleSkillCooldownMs` are SERVER rules — `feast.json` carries no reward, timer or cooldown.

`role.feast = { day, dineExp, dineZhenqi, servings, gifts:[...], cooldowns, attending }`. Admin action
`feast` resets the daily counters / clears unclaimed lì xì.
