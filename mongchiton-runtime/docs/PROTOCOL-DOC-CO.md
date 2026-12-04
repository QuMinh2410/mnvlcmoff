# Công pháp protocol: Dịch Cân Kinh, Độc Cô Cửu Kiếm, Giáng Long Thập Bát Chưởng

Read out of the original client, build `7c1bebf98598`. The "Công pháp" panel has three tabs:
Dịch Cân Kinh (`dck`, `server/src/gameplay/dck.cjs`), Độc Cô Cửu Kiếm (`dugu`, `dugu.cjs`) and
Giáng Long Thập Bát Chưởng (`gl18`, `gl18.cjs`). The three share one opcode block, one `Result`
and one `Look` packet, discriminated by a `manual` byte, so the whole block is listed here. All
three are implemented.

Both opcode tables (`L` client → server, `gt` server → client), the status constants
(`H`/`P`/`V` = 0/1/2), the flag bits (`tt`/`it`/`et` = 1/2/4, `Q`/`Z` = 1/2), the shared learn
drawer `_`, the hidden-attribute window `R`, all five readers (`mt` DckState, `kt` DuguState,
`xt` Gl18State, `yt` Result, `vt` Look) and the Giáng Long page class `z` are in
`chunk-TT4VHDC7.js`. The Độc Cô page class `Gf`, the Dịch Cân Kinh page `Ff`, the per-system
`manual` ids and level gates (`Bi`), the Look-to-state converter `qJ` and the request writers are
inline in `main.js`; `m-cong-phap-G32CDZEP.js` only re-skins those pages. Decode with
`node server/scripts/decode-chunk.cjs <chunk.js>`; see `docs/CLIENT-CHUNKS.md`.

Balance data for all three lives in `resolved-data/client-data/kungfu.json`
(`props`, `special`, `items` 7, `skills` 18, `dichCanKinh` 12, `dugu` 9, `gl18` 19). The client
loads it as `data/kungfu.json`. The few numbers it does not carry are local rules, kept in
`server/data/kungfu-rules.json` (Dịch Cân Kinh, Giáng Long) or as marked constants (Độc Cô).

The tabs show only when the client's feature map (`game.features`, filled by S1190) has the tab's
`Bi[].feature` open: 2090 `dck`, 2070 `dugu`, 2077 `gl18`. `gameplay/unlocks.cjs` sends them open
at login (`docs/FEATURE-UNLOCKS.md`); the level gates (`Bi[].level` 61 / 62 / 70) stay, in the
client and server-side on every learn.

All integers are big-endian (`network/codec.cjs`).

## Opcodes

| id | dir | body | meaning |
|---|---|---|---|
| 760 | C | `u8 part` | `DckView` — Dịch Cân Kinh state; `part` 1 means the learn drawer just opened |
| 761 | C | `u8 grade` · `u8 direct` | `DckLearn` — `grade` is `min(state.grade + 1, 255)`; `direct` 1 spends the cơ duyên bar instead of items |
| 762 | C | `u8 part` | `DuguView` — Độc Cô state; `part` 1 means the learn drawer just opened |
| 763 | C | `u8 grade` | `DuguLearn` — `grade` is `state.grade + 1` (`min(grade + 1, 255)`) |
| 764 | C | — | `DuguHidden` — kích hoạt thuộc tính ẩn |
| 765 | C | `u8 on` | `DuguAura` — toggle "Hiển thị ngoài" |
| 766 | C | `u8 part` | `Gl18View` — sent with 0 on open, 1 when the learn drawer opens |
| 767 | C | `u8 grade` | `Gl18Learn` — `grade` is `rows[state.grade].show` |
| 768 | C | `u8 slot` · `i32 skillId` | `Gl18Mix` — `slot` is 1-based; `skillId` 0 clears |
| 769 | C | — | `Look` — declared in `L` but never sent by this build |
| 775 | C | `u8 manual` · `u8 grade` | `GM` — the panel's dev "Đặt tầng" box; the local server swallows it unanswered |
| 770 | S | see below | `DckState` |
| 771 | S | see below | `DuguState` |
| 772 | S | see below | `Gl18State` |
| 773 | S | see below | `Result` (all three systems) |
| 774 | S | see below | `Look` (all three systems) |

`manual` (`Bi[].manual`): 1 `gl18`, 2 `dck`, 3 `dugu`.
`status`: 0 Fail, 1 OK, 2 Refused. Only Fail re-arms the drawer's auto loop; Refused stops it.
Inbound sizes in `validate()`: 760 → 1, 761 → 2, 762 → 1, 763 → 1, 764 → 0, 765 → 1, 766 → 1,
767 → 1, 768 → 5, 775 → 2 (each module exports its own as `packets.sizes`).

## Server → client layouts

- **S771 DuguState** (reader `kt`), a fixed **22 bytes**:
  `u8 grade` · `i32 lucky` · `u8 flags` · `i32 have` · `i32 zhenqi` · `i32 ticketUp` ·
  `i32 ticketDown`
  - `flags`: bit 1 `hidden` (thuộc tính ẩn activated), bit 2 `aura` ("Hiển thị ngoài" on),
    bit 4 `canAura` (the checkbox is enabled).
  - `have` = how many of `dugu[grade].item` the character holds (the drawer compares it with
    `itemCount`, and greys the slot when it is 0).
  - `zhenqi` = current chân khí, compared with `dugu[grade].zhenqi`.
  - `ticketUp` / `ticketDown` = how many `special.ticketUp` (9494) / `special.ticketDown` (9495)
    the character holds; the hidden-attribute window shows them as its two slots.
- **S773 Result** (reader `yt`), a fixed **11 bytes**:
  `u8 manual` · `u8 op` · `u8 status` · `i32 lucky` · `i32 jiyuan`
  - `lucky` and `jiyuan` are the *gains* of this attempt, floated as "Chúc phúc +N" /
    "Điểm cơ duyên+N", not the totals.
  - `op` is only checked by the Giáng Long page (`op === 1` = Learn); the Độc Cô page ignores it.
- **S774 Look** (reader `vt`):
  `u8 manual` · `i32 roleId` · `str name` · `u8 grade` · `u8 flags` · `i32 mainSkill` ·
  4 × `i32 mix` — `mainSkill`/`mix` are Giáng Long fields and are 0 for Độc Cô; `flags` uses the
  same bits 1/2.
  For Dịch Cân Kinh `flags` is bless 1 / hoạt huyết 2; for Giáng Long it is 0 and the reader
  (`qJ`) takes `unlock` from `gl18.find(grade === look.grade).mixUnlock`.
- **S770 DckState** (`mt`), a fixed **18 bytes**: `u8 grade` · `i32 lucky` · `i32 jiyuan` ·
  `u8 flags` (bit 1 `bless`, bit 2 `hoatHuyet`) · `i32 hoatHuyetSeconds` · `i32 have`.
  - `have` = bag count of `dichCanKinh[grade].item` (9408 Dịch Cân Đơn).
  - `hoatHuyet` un-greys the Dịch Cân Hoạt Huyết (90001) slot; the page prints
    `<name> (<hoatHuyetSeconds> giây)`. The drawer's cơ duyên bar is `jiyuan / props.dckJiyuanMax`
    and the "Lĩnh ngộ" (direct) button is enabled only when it is full.
  - `bless` is read but not drawn by this build.
- **S772 Gl18State** (`xt`), a fixed **31 bytes**: `u8 grade` · `i32 lucky` · `u8 unlock` ·
  `i32 mainSkill` · 4 × `i32 mix` · `u8 ready` · `i32 have`.
  - `unlock` = how many of the four mix slots are open; `mainSkill` is the chưởng icon, greyed by
    the page while `grade < 6`; `have` = bag count of `gl18[grade].item` (2042 Bí Kíp Giáng Long).
  - `ready` is read but not drawn by this build.

All five layouts are checked against readers that mirror the client's in
`server/tests/kungfu.test.cjs` (dck, gl18, Result, Look) and `dugu.test.cjs`.

## The `dugu` table

`kungfu.json.dugu`, nine rows, `id` 1..9 and in client order: `Tổng Quyết Thức`,
`Phá Kiếm Thức`, `Phá Đao Thức`, `Phá Thương Thức`, `Phá Tiên Thức`, `Phá Sách Thức`,
`Phá Chưởng Thức`, `Phá Tiễn Thức`, `Phá Khí Thức`.

| field | used for |
|---|---|
| `name`, `subDesc`, `mainDesc` | row label, drawer description, the big description pane |
| `icon`, `effect` | list icon, and the `res/data/mc/gugu9jian/<grade+1>.swf` companion effect |
| `attack`, `defence`, `hp`, `mp`, `sp` | the "Lĩnh ngộ sẽ có thuộc tính thêm sau" columns |
| `item`, `itemCount` | cost; item 1231 `Hỗn Nguyên Đơn` for every row, 4–15 per attempt |
| `zhenqi` | chân khí cost, 250 → 2000 |
| `rateShow` | success rate per ten-thousand; the drawer prints `rateShow / 100 + '%'` (1% → 10%) |
| `luckyMax` | chúc phúc bar size, 3600 → 2000 |
| `degree`, `degreeXj`, `richLevel` | the three coloured "Độ khó / Cấp thưởng" lines |

`kungfu.json.props`: `duguRequiredLevel` 62, `duguTicketNeed` 1000, `duguHiddenPoints` 999.
`kungfu.json.special`: `ticketUp` 9494 (`Độc Cô Cửu Kiếm (Thượng)`), `ticketDown` 9495
(`Độc Cô Cửu Kiếm (Hạ)`). The hidden window's own label is `<ticketUp>*1000 + <ticketDown>*1000`,
which is `duguTicketNeed` twice.

Related client copy: "Chỉ người chơi cấp 62 trở lên mới luyện được Độc Cô Cửu Kiếm-Tâm Quyết",
"Độc Cô Cửu Kiếm không thể lĩnh ngộ vượt cấp", "Lĩnh ngộ tầng 9 Độc Cô Cửu Kiếm có thể kích hoạt
thuộc tính ẩn", "Kích hoạt xong sẽ nhận được điểm thuộc tính tiềm ẩn 999 điểm" and
"Lĩnh ngộ thất bại sẽ tăng điểm chúc phúc nhất định; điểm chúc phúc càng cao xác suất nâng cấp
thành công càng lớn". Using item 1231 opens this tab (`0x4cf → kungfu:open {manual:"dugu"}`).

## What `server/src/gameplay/dugu.cjs` does with it

Implemented, with the real table. Local decisions, all marked in the source:

- A failed attempt grants `props.dckBlessLucky` (100) chúc phúc, capped at the row's `luckyMax`.
  The per-failure step is the one number the table does not carry; 100 is the blessing
  granularity the table itself names (one Chúc Phúc Đơn for Dịch Cân Kinh).
- Chance is `min(10000, rateShow + lucky)`, and a full bar (`lucky >= luckyMax`) is a guaranteed
  lĩnh ngộ — the rule the panel's help text and the sibling Luyện thể copy describe.
- The cost is spent on failure as well as success, and the bar resets on success.
- `canAura` is set once all nine chiêu are learned. The client never tells us the exact
  condition; this is the reading that matches "Lĩnh ngộ tầng 9 … mới kích hoạt".
- `duguHiddenPoints` (999) is rolled once over the four character attributes and stored, then
  converted with `gameplay.cjs`'s own per-point weights. The original distribution rule
  ("phân phối ngẫu nhiên (九剑+九阳)") is not captured.
- Only `DuguLearn` answers with a Result; `DuguHidden` and `DuguAura` answer with S771 alone,
  because the Độc Cô page feeds every Result straight into the learn drawer.
- `aura` is stored and echoed in `flags`, but the look entry (`kind`) that draws the outward
  Độc Cô glow on the character is not identified in this build, so nothing is added to
  `appearance.cjs`.

Bag counts (`have`, costs) read bag slots only (`slot >= 100`); an earlier version counted the
worn-gear slots below 100 instead, so items in the bag never showed or paid.

## Dịch Cân Kinh: the `dichCanKinh` table and `server/src/gameplay/dck.cjs`

Twelve rows, `id` 1..12 (`Vi Đà Hiến Chử` … `Điếu Vĩ Thế`). The page shows `rows[view - 1]`
("Lĩnh ngộ thức này có kỹ năng sau": `attack`/`defence`/`hp`/`mp`/`sp`, then
`Cách Không Độ Khí:+skillCachKhong` and `Từ Hàng Phổ Độ:+skillTuHang`); the learn drawer shows
`rows[state.grade]`: `item`/`itemCount` (9408 Dịch Cân Đơn, 1–12), `rateShow` (30% → 5%),
`luckyMax` (100 → 5000), and the cơ duyên bar against `props.dckJiyuanMax` (4000).

- Gate `props.dckRequiredLevel` (61). No quest requirement. Learning past the next thức is refused.
- Normal attempt: spends the row's items on success and failure. Chance
  `min(10000, rateShow + lucky)` per ten-thousand, and a full bar (`lucky >= luckyMax`) is sure,
  as in Độc Cô. A failure adds `kungfu-rules.json dck.luckyPerFail` (100) chúc phúc, capped.
  Every attempt adds `dck.jiyuanPerAttempt` (100) cơ duyên, capped at 4000 — the panel's note
  says success and failure both add it; the step is local. Cơ duyên carries across thức; chúc phúc
  resets on success.
- Direct (`direct` 1): allowed only with a full cơ duyên bar; no items, always succeeds, empties
  both bars — the drawer's own confirm text.
- Result gains: `lucky` = the chúc phúc added (failures), `jiyuan` = the cơ duyên added.
- Rows are read as the **total** at that thức, not increments (the skill columns run +1 … +11,
  +15, which only make sense as totals). `dck.add(r)` returns the learned row's
  attack/defence/hp/mp/sp as `[atk, def, 0, 0, hp, mp, pp]`.
- Skills: the first thức grants Cách Không Độ Khí (52006) and Từ Hàng Phổ Độ (52007) at level 1
  if the character lacks them, and the row's `+N` is added to their level everywhere
  `combat/skill-stats.cjs level()` is read (heal amount, buff duration, proc chance). From thức 6
  the character holds Dịch Cân Hoạt Huyết (90001): `props.dckHoatHuyetSeconds` has seven entries,
  thức 6..12, as the skill's own text lists. Below thức 6 it is taken back (that skill comes only
  from here).
- The skill-90001 cast in `gameplay.cjs` keeps reading `r.training.dichCanKinhStance`; `dck.sync`
  writes that field from the thức count (deleted below 6), so the immunity duration
  (`server/config/skill-effects.json` 90001) and the panel cannot disagree. A stance stored
  before this module existed becomes the thức count on first load.
- Chúc Phúc Đơn-Dịch Cân (1317, `kungfu-rules.json dck.blessItem`): using one adds
  `props.dckBlessLucky` (100) to the next thức's bar, capped, and sets `bless` until that thức is
  learned. Items 9408/2042/1231 are not sent to the server on use: the client opens the tab
  itself (`Tct`/`xct` in main.js).

## Giáng Long Thập Bát Chưởng: the `gl18` table and `server/src/gameplay/gl18.cjs`

Nineteen rows, `grade` 0..18, `show` 1..18 (rows 17 and 18 both show 18). Read from the page:

- `rows[state.grade]` is the thức being learned: cost `item`/`itemCount` (2042 Bí Kíp Giáng Long,
  2–10), `copper` ("Đồng:", 36 000 → 648 000), `rateShow`, `luckyMax`, and the request carries its
  `show`. It is also the state after `state.grade` thức: `mixUnlock` (0, 1 at 6, 2 at 12, 3 at
  18; `qJ` looks it up by `grade`) and the chưởng id `skill` (88001, 88002 from 12, 88003 at 18).
  Row 18 repeats row 17's numbers with 88003 and `mixUnlock` 3: it is the finished state and is
  never learned (`rateShow` 0).
- `rows.find(show === learned)` is what the learned thức gives ("Thuộc tính thêm":
  attack/defence/hp/mp/sp/crit/dodge, "Tầng võ học cộng thêm": `skillGrade` for Võ học môn
  phái, giang hồ and khác alike). Totals again, not increments.

Implemented:

- Gate `props.gl18RequiredLevel` (70). No quest requirement. Refusal texts are the page's own
  ("Không thể lĩnh ngộ vượt cấp thức này").
- An attempt spends the items and the copper whatever the outcome; chance and the full-bar rule
  as above. A failure adds `ceil(luckyMax × kungfu-rules.json gl18.luckyPerFailRatio)` (0.1), so
  ten failures at most — the table names no step for this tab.
- `gl18.add(r)` folds the shown row into `stats()`. `skillGrade` is added to the level of every
  learned skill except the chưởng itself and the basic attack 50000 (`skill-stats.cjs level()`).
- The chưởng: from thức 6 (the skill text and the page's grey-until-6 icon) the character holds
  the tier `rows[grade].skill` at level = thức count; a tier change replaces the old id and keeps
  its shortcut slot. It is a mode-1 single-target attack in `server/data/skills.json`, so it goes
  through the normal cast path (damage `atk + level × 10`).
- Tổ hợp (Gl18Mix): slot `1..unlock` only; `skillId` must be in `special.mixSkills` and learned
  by the character (local, `gl18.mixNeedsLearned`), 0 clears. A skill already in another slot
  moves out of it: the page swaps two slots by sending Mix(to, held-by-from) then Mix(from,
  old-of-to). Lowering the thức count clears slots past the new `unlock`. Answered with S772 only
  (the page ignores a Result whose op is not Learn).
- A cast of the held chưởng carries its open tổ hợp skills (`gl18.mix`, `SkillRuntime.mix`):
  the utility skills (52002–52005, 53019–53025) roll through `SkillRuntime.direct`, Đại Kim Cang
  Lực multiplies the hit, Ngũ Độc Kỳ Kinh poisons, Điểm Huyệt Tiệt Mạch rolls through `acupoint`,
  Hấp Tinh Đại Pháp drains — each on its own level and chance, as when it rides a party skill.
- `props.gl18AdvancedShowGrade` (6) and `special.advancedItem` (9298 Nguyên liệu cao cấp) are not
  read by this build's page and the table gives no count, so they cost nothing here.

## Integration

- `gameplay.cjs` builds `dck`, `dugu` and `gl18`, chains their `handle` after Đan Điền/Cảnh giới,
  calls their `init(r)`, and folds `dck.add`, `dugu.add`, `gl18.add` into `stats()` beside
  `meridian.add`, so the character sheet (S380/S113) and combat use the same numbers.
  `onChange` is `sheet` + `self` + `inventory.snapshot`; `onSkills` resends 211/1212 when a tab
  grants or removes a skill. `dck.use` joins the item-use chain for item 1317.
- `dugu.login` runs from `app.cjs`'s login and admin-refresh lists. `dck` and `gl18` expose the
  same `login(ws)`, but nothing pushes them unasked: the pages request their state when opened.
- 775 (`GM`) is consumed by `dck.cjs` with no answer and no change, whatever the `manual` byte.
- Items: `require("./dugu.cjs").items` is `kungfu.json.items` (1231, 1317, 2042, 9298, 9408,
  9494, 9495) with the material shape the mall gives 1231/2042/9408 (kind 1, stack 99999,
  flags 11); `inventory.cjs` splices them into its catalog, so they can be granted by the admin
  page, dropped and used. Where the mall or `original-items.json` already has an id, that row
  wins.
- Admin (`src/admin/actions.cjs` `kungfu`): `{ system: 'dck'|'dugu'|'gl18', grade, lucky,
  jiyuan?, hidden? }`. Grades are clamped to 12 / 9 / 18, the bar to the next row's `luckyMax`,
  and the granted skills follow (`dck.set` / `gl18.set`). The older `training` action (Dịch Cân
  stance 6..12, or 0) now sets the Dịch Cân Kinh thức count. The detail view carries
  `kungfu: { dck, dugu, gl18 }`.
- Độc Cô role fields: `dugu.grade` (0..9), `dugu.lucky` (0..`luckyMax` of the next row),
  `dugu.hidden`, `dugu.aura`, `dugu.hiddenPoints` (4 attribute counts summing to 999 when
  `hidden`). Dịch Cân Kinh: `dck = { grade 0..12, lucky, jiyuan 0..4000, bless }`. Giáng Long:
  `gl18 = { grade 0..18, lucky, mix: [4 skill ids] }`.
- Note: `dugu.add` sums every learned row, while the two newer tabs read their rows as totals.
  The dugu rows (attack 450, 900, … 4050) look like totals as well; left as it was.
