# Kết hôn protocol (marriage)

Read out of the original client, build `7c1bebf98598`. Unlike Sư đồ, marriage uses **one packet id
per message** in the `0x370`–`0x382` block; only three of them carry a sub-op byte.

The readers are in `src/chunk-NDEAGGZK.js` (`I` jade row, `O` whisper row, `h` self state,
`N` spouse detail, `J` couple inscription). The store is the `{name:"wedding"}` plugin in
`src/main.js`, which holds the socket handlers and the panel factory `rF`
(propose / affirm / success / divorce / whisper / swap / jade shop). The "Phối ngẫu" tab inside the
team window is `no` in `src/chunk-JZXHKH7C.js`; `src/m-hon-nhan-JDTQEBOO.js` is an alternative skin
that calls the same store with the same packet ids.

Recover both with `node server/scripts/decode-chunk.cjs <chunk.js> 12000`; see
`docs/CLIENT-CHUNKS.md`. All integers are big-endian and `str` is `u16 length` + UTF-8.

Balance data is `resolved-data/client-data/wedding.json`: `divorceFee` (2,000,000),
`jades` (8 grades, each `{id, price, skill1, skill2, good1, good2}`), `items` (24 rows — one
`Đối Bội` at `position 15` plus the `Tả Bội` / `Hữu Bội` halves at `position 16` per grade),
`skills` (18 rows: 6001–6004 `wugongType 5`, 6101–6107 Song Phi and 6201–6207 Liên Chi
`wugongType 6`) and `text`.

## Client → server

| id | hex | body | meaning |
|---|---|---|---|
| **880** | `0x370` | `i32 roleId` | open the cầu hôn panel against a target (from the name menu or the `wedding:propose` bus event) |
| **882** | `0x372` | — | list the jade shop |
| **884** | `0x374` | `i32 jadeId` | buy one Đối Bội |
| **885** | `0x375` | `i32 roleId` · `i32 jadeId` | send the proposal with that jade |
| **887** | `0x377` | `i32 fromId` · `i32 jadeId` · `u8 accept` | answer a proposal |
| **889** | `0x379` | — | refresh everything (throttled to 350 ms client-side) |
| **891** | `0x37b` | `u8 op` [· …] | lời thì thầm: `op 0` → ask to open the input window; `op 1` · `str text` → add (textarea maxLength 200); `op 2` · `i32 id` → delete |
| **893** | `0x37d` | `u8 op` · `i32 value` | ngọc bội: `op 0` (`value 0`) → current jade; `op 1` (`value` = jadeId) → stage the replacement; `op 2` (`value` = jadeId) → perform the swap; `op 3` (`value 0`) → take back the 1/2 jade |
| **895** | `0x37f` | `u8 op` [· `u8 accept`] | ly hôn: `op 0` → send the đơn ly hôn; `op 1` → force it now for `divorceFee`; `op 2` · `u8 accept` → answer the spouse's request |
| **897** | `0x381` | `i32 skillId` | Song Phi: teleport next to the spouse (`skillId` in 6101…6107, `Mtt`/`Ntt`) |

## Server → client

| id | hex | body |
|---|---|---|
| **881** | `0x371` | `i32 id` · `u8 head` · `str name` · `u16 level` · `str guild` · `u8 party` |
| **883** | `0x373` | `u8 n` · n × (`i32 id`, `i32 price`, `i32 skill1`, `i32 skill2`, `i32 good1`, `i32 good2`) |
| **886** | `0x376` | `i32 id` · `u8 head` · `str name` · `u16 level` · `str guild` · `u8 party` · *jade* · `u16 seconds` |
| **888** | `0x378` | `u8 spouseHead` · `str spouseName` · `u8 selfHead` |
| **890** | `0x37a` | `i32 jade` · `u8 tag` · then **only when `tag === 2`**: `i32 id` · `str name` · `u16 level` · `u8 party` · `u8 head` · `str guild` · `str spouseName` · `f64 exp` · `f64 expNeed` · `i32 hp` · `i32 maxHp` · `i32 atk` · `i32 def` · `f64 crit` · `f64 dodge` · `i32 showJade` · `i32 sceneId` · `str sceneName` · 4 × `f64 point` |
| **892** | `0x37c` | `u8 op`: `0` → nothing (opens the input window); `1` → one *whisper*; `2` → `i32 id`; `3` → `u8 n` + n × *whisper* |
| **894** | `0x37e` | `u8 op`: `0`/`1` → *jade*; `2` → `i32` (value ignored by the client; completes the swap) |
| **896** | `0x380` | `u8 kind`: `1` → the spouse asks for a divorce, `0` → the marriage ended |
| **898** | `0x382` | `i32 spouseId` · `str spouseName` · `i32 jade` · `i32 showJade` · `i32 favor` · `u8 flags` · `i32 cooldownMs` · skills: `u8 n` + n × `i32` · `str husbandName` · `str wifeName` · `f64 marriedAt` · `u8 spouseHead` |

- *jade* (`I`) = `i32 id` · `i32 skill1` · `i32 skill2` · `i32 good1` · `i32 good2`.
- *whisper* (`O`) = `f64 at` · `u8 who` · `i32 id` · `str text`, with `who 1` = "Bạn nói" and
  `who 2` = "Người ấy nói", i.e. it is **per viewer**, not a stored field.
- `898.flags`: bit `1` = the spouse is online, bit `2` is decoded as `dongChu` but nothing in this
  build reads it, bit `4` = a 1/2 jade is waiting to be reclaimed (this is what lights the
  "Nhận 1/2 ngọc bội đính hôn" lead after a divorce or a jade upgrade).
- `898.jade` is the grade/pair id the panels feed to `jadeParts()`; `898.showJade` is the worn half
  (it is handed to the paper doll's `setJade`). `890.showJade` is the spouse's worn half.
- `898.cooldownMs` is the Song Phi cooldown; the captured `cooldown` on skills 6101–6107 is 40,000 ms.
- `890.tag` is only ever branched on `=== 2`; any other value means "no spouse data".
- `888` is the only place `husband`/`wife` head ids travel; the names come from `898`.
- There is **no level gate** anywhere in the captured marriage flow.

## Related systems, recovered but out of scope here

- **Tiệc cưới (banquet)** is its own plugin (`{name:"feast"}` in `main.js`, data `feast.json`,
  panels `src/m-tiec-cuoi-EBC3B7P6.js`): C `1161` (`0x489`) gift list, C `1162` (`0x48a`) interact
  with a banquet table, S `1175`–`1179` (`0x497`–`0x49b`). The marriage-success panel gates its
  three tiers on the couple's favor reaching **250 / 2500 / 25000**.
- **Couple skill cast.** `game.coupleSkill` lives in the feast plugin: ids `[6003, 6004]`, cast via
  C **1167** (`0x48f`) `i32 skillId`, cooldown pushed back on S **1179** (`0x49b`)
  `i32 skillId` · `u32 ms`. This is the packet the existing `gameplay.cjs` stub for 6003/6004 and
  `admin/vip.cjs`'s tab-5 "phu thê" group were waiting on; `wedding.cjs` now makes the spouse and
  the learned skills exist, so a future `feast.cjs` can serve 1167.
- `MyConsort#动TA一下` ("Kêu gọi") and a few neighbouring strings survive in `wedding.json#text`
  but **no code in this build sends or reads them** — the nudge feature is not shipped, so no
  opcode exists for it.

## Local balance (not in the captured data)

- **Husband / wife side.** The halves are `good1` ("Tả Bội") and `good2` ("Hữu Bội") and the wire
  carries `husbandName` / `wifeName`, but nothing says which `role.sex` is which. `wedding.cjs`
  uses `sex 0` → husband → `good1`, `sex 1` → wife → `good2`.
- **Couple skill requirements.** The rows carry `charLevel` 30/40/50/60 while their tooltips say
  "Học được khi đạt cấp 3/4/5/6" — i.e. the jade grade. Both readings fit `grade = charLevel / 10`,
  so the module requires **both** the character level and the jade grade. The jade's own
  `skill1`/`skill2` (Song Phi / Liên Chi of that grade) are granted outright.
- **Favor.** The thresholds 250/2500/25000 are captured, the way favor is earned is not.
  `wedding.cjs` adds `+1` per minute the couple spends in the same scene, both online.
- **Proposal timeout** 60 s (the wire carries it as `u16 seconds`, the original value is unknown);
  **whisper history** capped at 20 lines; `jade op 1` additionally enforces "only a higher grade"
  from the swap panel's own note.
- The passive effects the tooltips describe (Phong Vũ Đồng Chu +30 % party exp, Hòa Hợp Song Tu
  faster zhenqi, Liên Chi shared potions, Thủ Hộ's death save) are **not** implemented here; this
  module only establishes the relationship, the jade and the learned skill list.

## Integration checklist

**Factory deps** (`server/src/gameplay/gameplay.cjs`, next to `guild` and `social`):

```js
const wedding = require("./wedding.cjs")({
  send, clients, roles, save, scenes, stats,
  grant: (r, id, count) => inventory.grant(r, id, count),
  changed: ws => { self(ws); sheet(ws); inventory.snapshot(ws); },
  // Song Phi needs an exact-coordinate move, which transferScene() does not do.
  warp: (ws, scene, x, y) => { … },
});
```

Chain `if (wedding.handle(ws, id, b)) return true;` in `handle`, call `wedding.login(ws)` from the
login path, `wedding.tick(ws)` from the tick (it self-throttles to 60 s) and `wedding.logout(ws)` on
disconnect. `changed` must re-send the skill list, because marriage grants `role.known[6001…6004]`;
`gameplay.self(ws)` already does via `state(ws)` (packets 211/1212). Without a `warp` dep, Song Phi
answers with a Vietnamese notice instead of teleporting.

**`validate()` in `network/codec.cjs`** — fixed inbound body sizes:

```js
{ 880: 4, 882: 0, 884: 4, 885: 8, 887: 9, 889: 0, 893: 5, 897: 4 }
```

**891** and **895** are variable (891: 1 for op 0, 5 for op 2, `3 + text bytes` for op 1; 895: 1 for
ops 0/1, 2 for op 2), so they get no entry — the module's reader throws `wedding length` on a
mismatch. None of these ids collide with the existing `{370, 371, 372}` entries, which are decimal.

**Role fields an admin panel would edit** — all under `role.wedding`:

| field | type | meaning |
|---|---|---|
| `spouse` | role id | the phối ngẫu, `0` when single |
| `spouseName` | string | cached name, used when the spouse's role is gone |
| `jade` | int | the couple's jade **grade id** (60100…60800) |
| `at` | ms | `marriedAt`, the "Ngày đính ước" on the item tooltip |
| `husband` / `wife` | string | the names frozen at the ceremony |
| `favor` | int | độ hảo hữu — gates the three banquet tiers at 250/2500/25000 |
| `whispers` | `[{ id, at, from, text }]` | the shared lời thì thầm log, mirrored on both roles |
| `reclaim` | item id | the 1/2 jade waiting to be taken back (drives `flags` bit 4) |
| `swap` | item id | the jade staged in the swap panel (transient) |
| `divorceFrom` | role id | a pending đơn ly hôn from the spouse |
| `songPhiAt` | ms | last Song Phi cast, for the 40 s cooldown |

Editing `spouse` must be done on **both** roles, and `jade`/`at`/`husband`/`wife` must match on both
or the two clients disagree. Clearing a marriage should also drop `role.known[6001…6004]`
(`wedding.divorce(role)` does all of this).

**Known catalog gap.** The 24 rows of `wedding.json#items` (60100…60802) are **not** in
`inventory.cjs`'s catalog, so packet 240 never defines them: the client's jade picker counts 0 of
each and the bag shows them as unknown. Merging those rows into the item definitions (positions 15
and 16, with `attack`/`hp`/`mp`/`sp`/`icon`/`iconBig` straight from the table) is a prerequisite for
the propose and swap flows to work end-to-end. `wedding.cjs` validates jade ids against the captured
table rather than the catalog, so it is already correct once the defs land.
