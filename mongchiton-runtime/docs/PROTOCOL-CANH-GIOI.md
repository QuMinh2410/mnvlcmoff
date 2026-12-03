# Cảnh giới protocol

Read out of the original client, build `7c1bebf98598`.

**Two different things are called "cảnh giới" in this client. Only the second one is a protocol.**

1. **Võ học cảnh giới** — the seven-tier badge drawn from the *sum of a character's skill levels*
   (thresholds `100, 250, 450, 700, 1000, 1400, 1900` in `chunk-YK442HTZ.js`, art
   `ui.jingjie.j1..j7`, shown both in the skill window and as look entry `kind = 52`). This is
   purely derived and is **already implemented** in `server/src/gameplay/appearance.cjs`
   (`realm()` + look kind 52). It has no packets of its own.
2. **Cảnh giới (Jingjie)** — the ten-realm Tàng Kinh Các progression, the third tab of the
   character window's "Mạch / Rèn luyện / Cảnh Giới / Đan điền" group. That is what the rest of
   this document describes. It is **not** implemented.

Opcodes and readers for the whole tab group are in `chunk-R36NKMCD.js`: `p` (client → server),
`f` (server → client), `x` (system enum), `M` (status), `A` (Cảnh giới actions), `U` (config
reader), `v` (state reader). The page class is `H` in `chunk-NZQHGTL2.js` (exported as `c`),
the shared learn drawer is `E` in the same chunk, the request writers are inline in `main.js`,
and `m-canh-gioi-HDVHUCMW.js` only re-skins the page. Decode with
`node server/scripts/decode-chunk.cjs <chunk.js>`; see `docs/CLIENT-CHUNKS.md`.

All integers are big-endian (`network/codec.cjs`). Every request starts with `u8 op`.

## Shared envelope — C 740, S 750 / 751 / 758

| id | dir | body | meaning |
|---|---|---|---|
| 740 | C | `u8 system` · `u32 version` | open a tab; `version` is the cached config version (0 cold) |
| 750 | S | `u8 system` · `u32 version` · *config* | per-system config, only when the version differs |
| 751 | S | `i32 now` · `i32 max` · `u8 dollLeft` · `u16 soulCount` · `u8 dollPerDay` | chân khí (owned by `meridian.cjs`) |
| 758 | S | `u8 system` · `u8 act` · `u8 status` · `i32 a` · `i32 b` | result of any action in the block |

`system` (`x`): 1 Meridian, 2 Dantian, **3 Jingjie**, 4 Biguan, 5 Lianti, 6 Zhenqi.
`status` (`M`): 0 Fail, 1 OK, 2 Refused.

## Cảnh giới — C 743, S 755

| op | body after op | meaning |
|---|---|---|
| 1 | `i32 level` | `Upgrade` — lĩnh ngộ the next realm; the client sends `state.level + 1` |
| 2 | `i32 ?` | `Weilie` — declared in `A` but never sent by this build; Vị Liệt Tiên Ban is server-driven |

The writer is `u8 op` · `i32 value`, so **C 743 is a fixed 5-byte body**.

- **S755 state** (reader `v`): `u8 open` · `u8 level` · `u8 floor` · `i32 zhufu` · `u8 weilie`
  — a fixed **8 bytes**.
  - `open` gates the action button entirely.
  - `level` = realms already lĩnh ngộ (0..`top`).
  - `floor` = the highest Tàng Kinh Các floor cleared. The panel enables realm `n` only when
    `floor >= n` and `n === level + 1` (`actState()`: `floor >= n && (floor >= level + 1 ||
    level + 1 - floor === 1)`, then "Bắt đầu lĩnh ngộ" when `level + 1 === n`), with the
    refusal text "Thông qua Tàng Kinh Các thứ N" / "Lĩnh ngộ cảnh giới trước".
  - `zhufu` = the blessing carried across attempts; the close-confirm dialog quotes it back.
  - `weilie` shows the "Liệt Tiên Ban đã kích hoạt" banner.

- **S750 config, `system = 3`** (reader `U`):
  - `u8 top` — number of realms; then `top` rows of
    `u8 id` · `str name` · `str desc` · `str descTupo` · `i32 atk` · `i32 def` · `i32 hp` ·
    `i32 mp` · `i32 sp` · `u8 attPhai` · `u8 attGiangHo` · `u8 attOther` · `i32 itemId` ·
    `i32 itemCount` · `u16 prob` · `i32 zhufuMax`
  - `i32 itemStone`
  - `items`: `u8 n` + n × `i32 id` · `str name` · `i32 icon`

## What the panel does with each field

- `prob` is per ten-thousand: the drawer prints `prob / 100 + '%'`.
- `zhufu` / `zhufuMax` is the chúc phúc bar; the panel tip is "Nâng cấp thất bại sẽ tăng điểm
  chúc phúc, điểm chúc phúc càng cao thì tỷ lệ nâng cấp thành công lần sau càng cao". The sibling
  Luyện thể copy spells the rule out as "Trị chúc phúc đạt 900 điểm sẽ lên cảnh giới", i.e. a
  full bar is a guaranteed breakthrough, and "Trị chúc phúc được giữ qua ngày".
- The drawer reads `levels[state.level]` — the *next* realm — for `itemId`, `itemCount`,
  `zhufuMax` and `prob`, and prints "Cần: <item> <itemCount> Quyển".
- `atk` / `def` / `hp` / `mp` / `sp` are printed as the realm's flat gains;
  `attPhai` / `attGiangHo` / `attOther` as "+N Tầng" of môn phái / giang hồ / khác võ học.
- `desc` is the "Cách nâng cấp" line of the per-realm tooltip; `descTupo` is read but unused by
  this build.
- Art is `res/ui/jingjie/<level>.png` plus `ui.char.jingjie.btn.{a,b,c}` for
  done / available / locked, so `level` and `floor` also index art.
- On `Result` with `act = 1`: status Fail re-arms the auto loop, status OK closes the drawer.

## Captured constants

These are the only Cảnh giới numbers in the client; everything else arrives in S750.

- **Ten realms.** The help text: "Tàng Kinh Các có 10 tầng, mỗi tầng do top 10 người chơi (ảnh)
  của server trấn thủ … Nâng cấp cảnh giới tầng trước, mới có thể nâng tầng tiếp theo, không thể
  nâng vượt cảnh giới". The page's button-coordinate arrays `W` and `P` hold exactly 10 entries
  and `viewLevel()` falls back to `top = 10`. Entry requirement: the level-60 daily dungeon
  Tàng Kinh Các.
- **Upgrade material**: "Nâng cấp cần thu thập đủ 《Tàng Kinh Bí Quyển》" — that is
  `config.itemId` / `config.itemStone`; the numeric item id is not in the client.
- **Vị Liệt Tiên Ban** (the `weilie` flag), from `chunk-3LTENEVM.js` `V.weilieGain` and the
  tooltip key: character attributes **+8888 tấn công, +5888 phòng thủ, +288888 sinh lực,
  +288 bạo kích, +588 né tránh**, plus the special "10% chance to trigger 3 s of invincibility;
  defence +20%, hp +50%".

## Blocked on

**There is no Cảnh giới balance table in the client.** The ten realm rows — names, `desc`,
per-realm `atk`/`def`/`hp`/`mp`/`sp`, the võ học tầng bonuses, `itemId`/`itemCount`, `prob`,
`zhufuMax` — are delivered only by S750 with `system = 3`.

- `server/scripts/client-data.cjs` decrypts every `data/*.json` the bundles reference. The names
  recovered from the decoded string tables of every file under `src/` are the 27 already in
  `resolved-data/client-data/_index.json`; there is no `jingjie.json`. Decrypting all 236
  `.vres` files in the mirror confirms it: 27 are those tables, the remaining 209 are scene JSON
  and VMAP terrain. The nearest thing is `kungfu.json`, which carries Dịch Cân Kinh, Độc Cô Cửu
  Kiếm and Giáng Long 18 Chưởng — not Cảnh giới.
- The realm progression also depends on the Tàng Kinh Các dungeon (`floor`), which is a separate
  unimplemented system; without it `floor` stays 0 and no realm is reachable.

So the table has to be observed from the original server (one S750 with `system = 3`) before
`server/src/gameplay/jingjie.cjs` can be written. Inventing ten realms of attributes, item
costs and success rates would violate the data-fidelity rule. The protocol above is complete.

Once the table exists, the module is a sibling of `meridian.cjs`:

- deps `{ send, save, onChange, random }`; `init(r)` seeds
  `r.jingjie = { level, floor, zhufu, weilie, open }`; `add(r)` returns the
  `[atk, def, crit, dodge, hp, mp, pp]` vector `gameplay.cjs` folds in next to `meridianAdd`
  (realms fill atk/def/hp/mp/pp, and `weilie` adds the five captured numbers above), while
  `attPhai`/`attGiangHo`/`attOther` are a skill-level bonus the skill runtime reads.
- packets with fixed inbound sizes for `validate()`: **740 → 5, 743 → 5**.
- role fields an admin panel would edit: `jingjie.level` (0..`top`), `jingjie.floor`,
  `jingjie.zhufu`, `jingjie.weilie`, `jingjie.open`.
- Do not touch `appearance.cjs` realm (look kind 52) while doing it: that is the skill-level
  badge of item 1 above, a different system that happens to share the word and the art folder.
