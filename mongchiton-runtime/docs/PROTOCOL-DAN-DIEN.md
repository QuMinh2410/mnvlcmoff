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
  `u8 learned` · then, only if at least 3 bytes remain, `u8 party` · `u8 spouseParty` ·
  `u8 wife`. So 7 bytes, or 10 with the qi-swirl tail.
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
  one; the only item id this block maps is `0x51b` = 1307 → `meridian:wuxuedan`, i.e. the Đan
  Điền Võ Học Đơn opens its own window. That is also the likely value of `config.itemPill`, but
  it is a mapping from the item-use table, not from the Đan Điền config, so treat it as a hint.

## Blocked on

**There is no Đan Điền balance table in the client.** The eight rows (`atk`, `def`, `crit`,
`dodge`, `hp`, `maxSkill`, `school`, `gangster`, `others`, `itemId`, `itemCount`, `rate`,
`luckyMax`) and the eight learnable võ học (`skills`) are delivered by the server in S750 and by
nothing else:

- `server/scripts/client-data.cjs` decrypts every `data/*.json` the bundles reference. The
  complete list recovered from the decoded string tables of every file under `src/` is the 27
  names already in `resolved-data/client-data/_index.json` — there is no `dantian.json`. Hashing
  every plausible name against the 236 `.vres` files in the mirror and decrypting all of them
  confirms it: 27 are the known tables, the other 209 are scene JSON and VMAP terrain.
- `res/data/mc/dantian/` holds only the swf animations.

So the table has to be observed from the original server (one S750 with `system = 2`) before
`server/src/gameplay/dantian.cjs` can be written. Inventing eight rows of attributes, success
rates and item costs would violate the data-fidelity rule. The protocol above is complete and
is everything the module needs besides those numbers.

Once the table exists, the module is a straight sibling of `meridian.cjs`:

- deps `{ send, save, onChange, onZhenqi, random, now }`; `init(r)` seeds
  `r.dantian = { level, lucky, learned, party }`; `add(r)` returns the
  `[atk, def, crit, dodge, hp, mp, pp]` vector `gameplay.cjs` folds in next to `meridianAdd`
  (Đan Điền fills slots 0–4 only), and `school`/`gangster`/`others` are a separate
  skill-level bonus the skill runtime reads.
- packets with fixed inbound sizes for `validate()`: **740 → 5, 742 → 5**.
- role fields an admin panel would edit: `dantian.level` (1..`top`), `dantian.lucky`,
  `dantian.learned` (bitmask), `dantian.open`, `dantian.unlocked`.
