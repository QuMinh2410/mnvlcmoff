# Đan Điền protocol

Read out of the original client, build `7c1bebf98598`. Đan Điền is the fourth tab of the
character window's "Mạch / Rèn luyện / Cảnh Giới / Đan điền" group, so it shares one opcode block
and one `Open` / `Config` / `Result` envelope with Kinh mạch (`meridian.cjs`), Luyện thể (Lianti)
and Cảnh giới.

Both opcode tables and every reader for the group live in `chunk-R36NKMCD.js`: `p` (client →
server), `f` (server → client), `x` (system enum), `M` (status), `S` (Đan Điền actions), `q`
(config reader), `j` (state reader), plus the shared `d` (item map) and `c` (i32 list) helpers.
The page class `Bf`, the drawer and the request writers are inline in `main.js`; the extra panel
`m-dan-dien-6U423634.js` only re-skins what `Bf` already built, and the Đan Điền Võ Học Đơn
window is the sibling class `xb`. Decode with `node server/scripts/decode-chunk.cjs <chunk.js>`;
see `docs/CLIENT-CHUNKS.md`.

All integers are big-endian, like the rest of the protocol (`network/codec.cjs`). Every request
in this block starts with `u8 op`.

## Shared envelope — C 740, S 750 / 751 / 758

| id | dir | body | meaning |
|---|---|---|---|
| 740 | C | `u8 system` · `u32 version` | open a tab; `version` is the config version the client has cached (0 on a cold start) |
| 750 | S | `u8 system` · `u32 version` · *config* | per-system config, only when the version differs |
| 751 | S | `i32 now` · `i32 max` · `u8 dollLeft` · `u16 soulCount` · `u8 dollPerDay` | chân khí (owned by `meridian.cjs`) |
| 758 | S | `u8 system` · `u8 act` · `u8 status` · `i32 a` · `i32 b` | result of any action in the block |

`system` (`x`): 1 Meridian, **2 Dantian**, 3 Jingjie, 4 Biguan, 5 Lianti, 6 Zhenqi.
`status` (`M`): 0 Fail, 1 OK, 2 Refused.

## Đan Điền — C 742, S 754

| op | body after op | meaning |
|---|---|---|
| 1 | `i32 0` | `Upgrade` — nâng cấp Đan Điền one level |
| 2 | `i32 skillId` | `Learn` — learn one Đan Điền võ học with a Đan Điền Võ Học Đơn |
| 3 | `i32 ?` | `Book` — declared in `S` but never sent by this build (learning from a bí kíp) |
| 4 | `i32 0` | `Panel` — the Võ Học Đơn window asks for a fresh state |

The writer is always `u8 op` · `i32 value`, so **C 742 is a fixed 5-byte body**.

- **S754 state** (reader `j`): `u8 open` · `u8 unlocked` · `u8 level` · `i32 lucky` ·
  `u8 learned` · then, only if at least 3 bytes remain (`reader.left >= 3`), `u8 party` ·
  `u8 spouseParty` · `u8 wife`. So **8 bytes, or 11 with the qi-swirl tail**.
  - `open` 0 → the panel prints "Chức năng chưa mở".
  - `unlocked` 0 → it prints "Hoàn thành nhiệm vụ phụ tuyến cấp 65 có thể tu luyện cấp kế tiếp".
  - `learned` is a bitmask over the config's `skills` array, bit `i` for `skills[i]`; the panel
    only ever shows the first 8, so one byte is the whole mask.
  - `party` / `spouseParty` / `wife` drive the four `res/data/mc/dantian/<party>/<level>.swf`
    qi swirls (own, spouse's). `party` 0 means the swirls stay hidden.

- **S750 config, `system = 2`** (reader `q`):
  - `u8 top` — number of levels; then `top` rows of
    `u8 id` · `str name` · `u8 maxSkill` · `i32 atk` · `i32 def` · `i32 crit` · `i32 dodge` ·
    `i32 hp` · `u8 school` · `u8 gangster` · `u8 others` · `str itemName` · `i32 itemId` ·
    `i32 itemCount` · `u16 rate` · `i32 luckyMin` · `i32 luckyMax` ·
    `schoolSkills` · `gangsterSkills` · `otherSkills`
    (each skill list is `u8 n` + n × `i32 skillId`).
  - `u8 n` then n × `i32 id` · `str name` · `str desc` · `i32 icon` · `i32 iconBig` ·
    `i32 coolMs` · `u8 useway` · `u8 depParam` · `i32 depValue` — the learnable Đan Điền võ học.
  - `i32 itemPill` · `i32 itemAdvanced` — Đan Điền Võ Học Đơn, and the advanced pill.
  - `items`: `u8 n` + n × `i32 id` · `str name` · `i32 icon` — icon/name cache for the drawer.

## What the panel does with each field

- `rate` is per ten-thousand: the drawer prints `rate / 100 + '%'`.
- `lucky` / `luckyMax` is the chúc phúc bar; the panel's own tip is "Nâng cấp thất bại sẽ tăng
  điểm chúc phúc / Chúc phúc càng cao thì thành công càng cao". `luckyMin` is read but unused by
  this build.
- `school` / `gangster` / `others` are printed as "+N tầng" for môn phái / giang hồ / khác võ học,
  and the three underlined labels tooltip the matching `*Skills` id lists.
- `maxSkill` is how many entries of `skills` the current level exposes.
- `Upgrade` is sent with value 0 — the server decides the target level from `state.level`.
- `Learn` is refused client-side unless a skill is picked and one Võ Học Đơn is held; the window
  says it costs 1 Đan Điền Võ Học Đơn and no bí kíp.
- On `Result` with `act = 1`, status OK shows "Nâng cấp Đan Điền thành công!", status Refused
  stops the drawer's auto loop.
- `res/data/mc/dantian/<level>.swf` is the centre animation, so `level` also indexes art.

## Captured constants

These are the only Đan Điền numbers that exist anywhere in the client; everything else is sent
by the server in S750.

- The eight level names, in `chunk-3LTENEVM.js` (`K`): `Cấp 1 [Càn]`, `Cấp 2 [Đoài]`,
  `Cấp 3 [Ly]`, `Cấp 4 [Chấn]`, `Cấp 5 [Tốn]`, `Cấp 6 [Khảm]`, `Cấp 7 [Cấn]`, `Cấp 8 [Khôn]` —
  and the Võ Học Đơn window states "Cấp cao nhất của Đan Điền là Cấp 8 [Khôn], có thể học 8 loại
  võ học Đan Điền khác nhau", so `top = 8` and `skills.length = 8`.
- The panel reserves exactly 8 skill slots in both windows.
- Unlock copy: "Đan điền: mở sau nhiệm vụ của Trưởng Lão ở Tương Dương" (guide step `dan-dien`,
  gated on feature flag `0x82c` and character level 61), and the per-level gate
  "Hoàn thành nhiệm vụ phụ tuyến cấp 65 có thể tu luyện cấp kế tiếp".
- Items 1231 (`Hỗn Nguyên Đơn`) and 2042 (`Bí Kíp Giáng Long`) open the Công pháp panel, not this
  one.
- **The item → panel map in `main.js` (`Tct`) names both Đan Điền items.** Decoded with
  `decode-chunk.cjs main.js 20000` (the default 1200-string window is far too small for `main.js`):
  `0x4cd` = **1229** → `meridian:open` with `tab: 'dantian'`, and `0x51b` = **1307** →
  `meridian:wuxuedan`. So 1307 is the Đan Điền Võ Học Đơn (`config.itemPill`) and 1229 is the item
  the Đan Điền tab itself is about — `Bích Linh Đơn`, icon 4748, a real entry of
  `resolved-data/original-mall.json` — i.e. the upgrade material. The same map gives 1222 → tab
  `lianti` and 1318 → tab `jingjie`.
- **The eight learnable võ học are `server/data/skills.json` tab 9, ids 58001–58008.** Eight
  skills, all `needLevel: 65`, each `book` equal to its own id, each `bookIcon: 4740`, and each
  `desc` opening with "[Đan Điền cấp N có thể học thông qua mật tịch]" for N = 1..8. That fixes the
  whole `skills` array *and* `maxSkill`: level N exposes exactly N skills. Three of them
  (58001 Phá Huyết Cuồng Sát, 58002 Ngưng Huyết Ly Hồn, 58004 Đạn Chỉ Thần Thông) are already
  referenced by `gameplay.cjs`'s `stats()`.
- **The three võ học groups come from the client's own tab mapping**, `chunk-YK442HTZ`'s
  `Tt(skill)`: `tab 1 → 门派绝学` (môn phái), `tab 2 → 江湖绝学` (giang hồ),
  `tab 3 / 4 / 5 → 其他绝学` (khác), anything else hidden. `schoolSkills` / `gangsterSkills` /
  `otherSkills` are therefore not invented — `dantian.cjs` rebuilds them from `skills.json` on load
  so the two tables cannot drift.
- Quest gates, recorded but **deliberately not enforced on this server**: the panel unlock
  "Đan điền: mở sau nhiệm vụ của Trưởng Lão ở Tương Dương" and the per-level
  "Hoàn thành nhiệm vụ phụ tuyến cấp 65 có thể tu luyện cấp kế tiếp". There is only one captured
  quest in this tree, so either gate would make Đan Điền permanently unreachable. `open` and
  `unlocked` are hard-coded to 1; the character-level requirement 61 (guide step `dan-dien`,
  feature flag `0x82c`) is kept, as is each skill's own `needLevel` 65.

## What was implemented, and with which numbers

`server/src/gameplay/dantian.cjs` + `server/data/dantian.json` + `server/tests/dantian.test.cjs`.

**There is still no Đan Điền balance table in the client**, and nothing in this work changed that:

- `server/scripts/client-data.cjs` decrypts every `data/*.json` the bundles reference. The
  complete list recovered from the decoded string tables of every file under `src/` is the 27
  names already in `resolved-data/client-data/_index.json` — there is no `dantian.json`. Hashing
  every plausible name against the 236 `.vres` files in the mirror and decrypting all of them
  confirms it: 27 are the known tables, the other 209 are scene JSON and VMAP terrain.
- `res/data/mc/dantian/` holds only the swf animations, and the mirror does not even carry those.

So, with the repo owner's explicit authorisation ("phần tỉ lệ chi phí cứ cho sample để có cảm giác
nâng cấp là được"), the per-level numbers are a **local balance sample**, kept strictly out of
`resolved-data/client-data/`:

| field | provenance |
|---|---|
| `top`, `levels[].id`, `levels[].name` | captured (the eight Bát Quái names) |
| `levels[].maxSkill` | captured — derived from the skills' own "[Đan Điền cấp N …]" desc lines |
| `skills[]` (ids, names, descs, icons, `coolMs`, `useway`, `depParam`, `depValue`) | captured from `server/data/skills.json` tab 9 |
| `schoolSkills` / `gangsterSkills` / `otherSkills` | captured — `chunk-YK442HTZ`'s own tab mapping |
| `itemPill` 1307, `levels[].itemId`/`itemName` 1229 `Bích Linh Đơn` | captured from `main.js`'s item → panel map |
| `minLevel` 61 | captured (guide step `dan-dien`) |
| `levels[].atk/def/crit/dodge/hp` | **sampled** |
| `levels[].school/gangster/others` | **sampled** |
| `levels[].itemCount`, `rate`, `luckyMax`, `luckyPerFail` | **sampled** |
| `itemAdvanced` (0) | **sampled** — not offered locally; its item id is not in the client |

The sampled curve is shaped like `meridian.json` and `weapon.json`: attributes rise ~1.5× per
level (atk 60 → 1010, def = 0.6·atk, crit = atk/15, dodge = atk/7.5, hp = 12·atk, so a maxed Đan
Điền lands just under a fully opened Kinh mạch), cost rises 5 → 120 Bích Linh Đơn, `rate` falls
9000 → 2000 per ten-thousand like `weapon.json`'s `upRate`, and `luckyMax` rises 200 → 480. Each
failure banks `luckyPerFail` = 20; the effective rate is
`rate + lucky/luckyMax × (10000 − rate)`, and a full bar is a guaranteed upgrade. Every one of
these is restated in `dantian.json`'s `"source"` and `"_sampled"` fields.

Deliberate omissions, so nothing is faked:

- `spouseParty` / `wife` are sent as 0: the spouse's qi swirl needs the marriage module, which is
  not wired in. `party` is the character's own `r.party` once `level > 0`.
- The `Book` action (learn from a bí kíp) is refused with a Vietnamese notice. The client never
  sends it, and there is no bí kíp table.
- `school`/`gangster`/`others` are returned by `tiers(r)`, not folded into `add(r)`: they are
  skill *levels*, and the skill runtime owns those.

## Integration checklist

**Factory** — `require("./dantian.cjs")({ send, save, onChange, learnSkill?, random?, now? })`:

- `send`, `save` as everywhere else; `onChange(ws)` should do what `meridian.cjs`'s does
  (`sheet`, `self`, `inventory.snapshot`, and the 116 appearance rebroadcast).
- `learnSkill(ws, skillId)` is optional and defaults to a no-op. Wire it to whatever grants
  `r.known[id]` so a learned Đan Điền võ học actually reaches the skill window; without it only the
  `learned` bitmask moves.
- Register in `gameplay.cjs`: `dantian.init(r)` inside `init`, `dantian.handle(ws, id, b)` in the
  handler chain (after `meridian.handle`, which returns `false` for `system = 2`),
  `dantian.login(ws)` on login, and `dantian.add(r)` folded into `stats()` next to `meridianAdd`
  (slots 0–4 only). `dantian.tiers(r)` belongs to the skill runtime, not `stats()`.
- `server/src/gameplay/inventory.cjs` already splices `meridian.json`'s `items` into its item
  definitions; `dantian.json`'s `items` (1229, 1307) need the same treatment or the two materials
  will not exist in the local catalog. 1229 is already a real mall item.

**Packet ids and body sizes for `validate()`** — `module.exports.packets.sizes`:

| id | dir | size | note |
|---|---|---|---|
| 740 | C | 5 | shared with `meridian.cjs` and `jingjie.cjs`; the same 5 everywhere |
| 742 | C | 5 | `u8 op` · `i32 value` |
| 750 | S | — | config, `system = 2` |
| 754 | S | 11 | state (8 + the 3-byte swirl tail) |
| 758 | S | 11 | result, `system = 2` |

**Role fields the admin panel edits** (all under `role.dantian`):

| field | range | meaning |
|---|---|---|
| `level` | 0..8 | realms of Đan Điền reached; 0 = "Chưa nâng cấp" |
| `lucky` | 0..`levels[level].luckyMax` | banked chúc phúc |
| `learned` | bitmask, bit *i* = `skills[i]` = 58001 + *i* | learned võ học |

`open` and `unlocked` are not role fields: they are always 1 (see the quest-gate note above).
`init()` clamps all three, so a hand-edited value cannot desync the panel.
