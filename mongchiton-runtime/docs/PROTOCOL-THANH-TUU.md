# Thành tựu — achievements (Accomplishment panel)

The in-game **Thành tựu / Accomplishment** panel (client string "Thành tựu và danh hiệu") is one unified
panel covering both achievements and danh hiệu (titles). Its wire layer was decoded from the mirrored
build `7c1bebf98598`, chunk `src/chunk-OZKQYQFC.js` (decode it with `server/scripts/decode-chunk.cjs`;
see docs/CLIENT-CHUNKS.md).

## Opcodes

The chunk carries two frozen opcode enums, `D` (client→server) and `E` (server→client):

| name        | C→S (D) | S→C (E) | owner |
|-------------|---------|---------|-------|
| Catalog     | 570     | 580     | `achievements.cjs` (shared: achievement rows + title rows) |
| Info        | 571     | 581     | `achievements.cjs` (per-player points / progress) |
| UseTitle    | 572     | —       | `titles.cjs` |
| Done (push) | —       | 582     | `achievements.cjs` |
| Claim       | 573     | 583     | `achievements.cjs` |
| Search      | 574     | 584     | `achievements.cjs` |
| Compare     | 575     | 585     | `achievements.cjs` |
| TitleList   | 576     | 586     | `titles.cjs` |
| TitleToggle | 577     | —       | `titles.cjs` |
| TitleToggleAll | 578  | —       | `titles.cjs` |
| HeadTitles  | —       | 587     | `titles.cjs` |

The Catalog (570/580) and Info (571/581) packets are **shared** between the two systems and are now
owned by `achievements.cjs`, which writes the full catalog (its achievement rows **plus** the title
rows built from `titles.cjs` `definitions`) and the real per-player info. `titles.cjs` keeps the pure
title opcodes. `titles.cjs` previously answered 570/580 and 571/581 with a title-only / empty-achievement
stub; those branches were removed when this module took them over.

## Bodies (big-endian; `str` = u16 length + bytes)

- **C570 Catalog**: `u32 cachedHash`. The client caches the last catalog in `localStorage` under the key
  `vlcm.achieve.catalog.v1` and sends back its hash. **No CDN resource is involved** — the catalog is
  server-pushed, not fetched.
- **S580 Catalog**: `u32 hash, u8 flags` (`1`=same, `2`=last). When the client's hash matches, only the
  5-byte header is sent (`flags` has the same bit); the client keeps its cache. Otherwise:
  `u16 n, n×achieveRow, u16 m, m×titleRow`, where
  `achieveRow = i32 id, u8 kind, i32 count, i32 point, i32 ico, i32 goodId, str name, str title, str desc, str note, str goodName`
  and `titleRow = i32 id, str name, i32 valid, i32 atk, i32 def, i32 crit, i32 eva, i32 moveSpeed, i32 atkSpeed`
  (the title stat columns are always 0, as `titles.cjs` always sent). The catalog may be split across
  several parts; the `last` bit marks the final one (this server sends it all in one part).
  **`childKind` is NOT on the wire** — it is a server-only condition code (see below).
- **C571 Info**: empty.
- **S581 Info**: `i32 points, i32 maxPoints, i32 titleCount, f64 owed,
  u16 d, d×{i32 id, u8 flags(1=rewardPending)}, u16 p, p×{i32 id, f64 value}`. The `d` (done) set lists
  completed achievements, with the pending bit set while an item reward is still unclaimed; the `p`
  (prog) map gives the current progress value of each in-progress achievement. `owed` stays 0 (the
  client's "every point = 1 HP / 1 lễ kim" bonus is not implemented) and `titleCount` is the number of
  completed achievements that carry a reward title.
- **S582 Done** (push on a *new* completion): `i32 id, u8 flags(1=rewardPending,2=mailed), i32 points`.
- **C573 Claim**: `i32 achieveId`. **S583 Claim**: `i32 id, u8 ok`.
- **C574 Search**: `u16 page, str name` (variable; length-checked in `handle`).
  **S584 Search**: `u16 page, u8 n, n×{i32 id, str name, u16 level, u8 party}`.
- **C575 Compare**: `i32 playerId`. **S585 Compare**: `i32 id, str name, i32 points, u16 d, d×i32 id,
  u16 p, p×{i32 id, f64 value}`.

Fixed inbound sizes added to `network/codec.cjs` `validate()`: `573`=4, `575`=4 (570/571/572/576/577/578
were already registered with ranking/titles). `574` is variable and self-checked.

## Catalog data (LOCAL until the publisher table ships)

The catalog is server-authored. `achievements.cjs` loads
`resolved-data/publisher/achievements.json` (the publisher's authoritative 157-row table) **when it is
present**; that file is NOT in this tree, so until it is the module falls back to the **LOCAL**
`server/data/achievements.json` (marked `source`, like `welfare.json` / `giftcodes.json` / the EXP and
drop curves). Every row, threshold (`count`), point value (`point`) and reward there is a LOCAL rule;
all reward item ids (`goodId`) are real publisher catalog ids. A changed catalog changes the FNV-1a
`hash`, which invalidates the client cache.

## childKind — server-only condition codes

`childKind` groups an achievement onto a condition evaluated from state the engine already tracks
(`CONDITIONS` in `achievements.cjs`). It is a **LOCAL enum**; if the publisher table lands with its own
`childKind` numbering, reconcile `CONDITIONS` with it.

| childKind | condition | backing state |
|-----------|-----------|---------------|
| 1  | account login days          | `welfare.online.loginTotal` |
| 2  | cumulative online hours     | `role.achievements.onlineSeconds` (accrued in `tick`) |
| 10 | character level             | `role.level` |
| 11 | cultivation realm tier      | `appearance.realm` |
| 12 | meridian fully opened       | `role.meridian` (tier 1 + hoThe + all process) |
| 13 | Độc Cô Cửu Kiếm moves       | `role.dugu.learned.length` |
| 20 | married                     | `role.wedding.spouse` |
| 21 | guild member                | any `guildData.members` contains the role |
| 22 | wealth (copper)             | `role.copper` |
| 30 | highest mount grade         | `role.mounts.list[].grade` |
| 31 | number of mounts            | `role.mounts.list.length` |
| 32 | highest equipment star      | `role.inventory.slots[].stars` |
| 40 | **INERT** — players defeated (PvP) | no backing state yet |
| 41 | **INERT** — siege/war participation | no backing state yet |

Rows whose `childKind` has no evaluator (40/41) are **inert**: they report 0 progress and never
complete, as marked in each row's `note`. They stay that way until the server tracks PvP-kill / siege
state.

## Behaviour

- Progress is folded in on login (silently, no toast — catches up a high-level character), on the 5 s
  `tick`, and before answering Info. A newly completed achievement awards its `point` immediately and
  pushes **S582** (one toast). Its reward **title** string is recorded on `role.achievements.titles`,
  and if a danh-hiệu definition shares that name it is also added to `role.titlesGranted` so it shows on
  the head.
- The reward **item** (`goodId`, quantity from `goodNum`, or parsed from a trailing `xN` in `goodName`)
  is handed out only on **Claim** (573), exactly once; a second claim, an unfinished achievement, or a
  full bag is refused with `ok=0` and an S112 notice.
- Per-player state lives on `role.achievements` (`points`, `completed[]`, `claimed[]`, `titles[]`,
  `onlineSeconds`), so it persists with the rest of the character.
