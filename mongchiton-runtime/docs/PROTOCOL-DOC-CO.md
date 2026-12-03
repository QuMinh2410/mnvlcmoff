# Độc Cô Cửu Kiếm protocol

Read out of the original client, build `7c1bebf98598`. Độc Cô Cửu Kiếm is the middle tab of the
"Công pháp" panel, which also holds Dịch Cân Kinh (`dck`) and Giáng Long Thập Bát Chưởng
(`gl18`). The three share one opcode block, one `Result` and one `Look` packet, discriminated by
a `manual` byte, so the whole block is listed here.

Both opcode tables (`L` client → server, `gt` server → client), the status constants
(`H`/`P`/`V` = 0/1/2), the flag bits (`tt`/`it`/`et` = 1/2/4), the shared learn drawer `_`, the
hidden-attribute window `R` and all five readers (`mt` DckState, `kt` DuguState, `xt` Gl18State,
`yt` Result, `vt` Look) are in `chunk-TT4VHDC7.js`. The Độc Cô page class `Gf`, the Dịch Cân Kinh
page `Ff`, the per-system `manual` ids (`Bi`) and the request writers are inline in `main.js`;
`m-cong-phap-G32CDZEP.js` only re-skins those pages. Decode with
`node server/scripts/decode-chunk.cjs <chunk.js>`; see `docs/CLIENT-CHUNKS.md`.

Balance data for all three lives in `resolved-data/client-data/kungfu.json`
(`props`, `special`, `items` 7, `skills` 18, `dichCanKinh` 12, **`dugu` 9**, `gl18` 19) — the
client loads it as `data/kungfu.json`, so Độc Cô needs no server-side table at all.

All integers are big-endian (`network/codec.cjs`).

## Opcodes

| id | dir | body | meaning |
|---|---|---|---|
| 760 | C | `u8 part` | `DckView` — Dịch Cân Kinh state; `part` 1 means the learn drawer just opened |
| 761 | C | `u8 grade` · `u8 direct` | `DckLearn` — `grade` is `state.grade + 1`; `direct` 1 spends the cơ duyên bar instead of items |
| **762** | **C** | `u8 part` | **`DuguView`** — Độc Cô state; `part` 1 means the learn drawer just opened |
| **763** | **C** | `u8 grade` | **`DuguLearn`** — `grade` is `state.grade + 1` (`min(grade + 1, 255)`) |
| **764** | **C** | — | **`DuguHidden`** — kích hoạt thuộc tính ẩn |
| **765** | **C** | `u8 on` | **`DuguAura`** — toggle "Hiển thị ngoài" |
| 766 | C | `u8 part` | `Gl18View` |
| 767 | C | `u8 grade` | `Gl18Learn` — `grade` is the row's `show` field |
| 768 | C | `u8 slot` · `i32 skillId` | `Gl18Mix` — `slot` is 1-based; `skillId` 0 clears |
| 769 | C | — | `Look` — declared in `L` but never sent by this build |
| 775 | C | — | `GM` — dev op; the local server must refuse it |
| 770 | S | see below | `DckState` |
| **771** | **S** | see below | **`DuguState`** |
| 772 | S | see below | `Gl18State` |
| **773** | **S** | see below | **`Result`** (all three systems) |
| **774** | **S** | see below | **`Look`** (all three systems) |

`manual` (`Bi[].manual`): 1 `gl18`, 2 `dck`, **3 `dugu`**.
`status`: 0 Fail, 1 OK, 2 Refused. Only Fail re-arms the drawer's auto loop; Refused stops it.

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
- **S770 DckState** (`mt`), 18 bytes: `u8 grade` · `i32 lucky` · `i32 jiyuan` · `u8 flags`
  (bit 1 bless, bit 2 hoạt huyết) · `i32 hoatHuyetSeconds` · `i32 have`.
- **S772 Gl18State** (`xt`), 31 bytes: `u8 grade` · `i32 lucky` · `u8 unlock` · `i32 mainSkill` ·
  4 × `i32 mix` · `u8 ready` (1 = ready) · `i32 have`.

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

## Integration checklist

- Factory: `require("./gameplay/dugu.cjs")({ send, save, onChange, onZhenqi, random })`.
  - `onChange(ws)` should do what `meridian.cjs` gets: `sheet(ws)`, `self(ws)`,
    `inventory.snapshot(ws)` and a 116 re-broadcast to observers.
  - `onZhenqi(ws)` should be `meridian.qi` — chân khí is spent here but packet 751 is
    `meridian.cjs`'s.
  - Chain `dugu.handle(ws, id, b)` in `gameplay.cjs` next to `meridian.handle`, call
    `dugu.init(r)` from `init(r)` and `dugu.login(ws)` from the login path.
- Stats: `dugu.add(r)` returns `[atk, def, crit, dodge, hp, mp, pp]`, the same vector order as
  `meridian.add`, so it folds in beside `meridianAdd` in `stats()`. Độc Cô fills atk, def, hp,
  mp, pp from the rows, and may fill crit/dodge once the hidden points are rolled.
- `validate()` in `network/codec.cjs` must learn the fixed inbound sizes, or a mismatch closes
  the socket: **762 → 1, 763 → 1, 764 → 0, 765 → 1** (also exported as
  `require("./dugu.cjs").packets.sizes`). The module throws `dugu packet length` on its own too.
- Items: `inventory.cjs` builds its definition list from `server/data/*.json` plus
  `meridian.json.items`. The three Độc Cô items (1231 `Hỗn Nguyên Đơn`, 9494/9495 the two halves
  of the Tâm Quyết) are not in it, so they cannot sit in a bag yet.
  `require("./dugu.cjs").items` exposes `kungfu.json.items` for the same splice
  `meridian.json.items` gets.
- Opcode 775 (`GM`) is the original server's dev grant; the local server must not answer it.
- Role fields an admin panel would edit: `dugu.grade` (0..9), `dugu.lucky` (0..`luckyMax` of the
  next row), `dugu.hidden`, `dugu.aura`, `dugu.hiddenPoints` (4 attribute counts summing to 999
  when `hidden`). The gate is `role.level >= 62`.
- Not implemented, same opcode block, separate modules: Dịch Cân Kinh (760/761 → 770) and
  Giáng Long Thập Bát Chưởng (766/767/768 → 772). Their tables are in the same `kungfu.json`
  (`dichCanKinh`, `gl18`, `props.dck*`, `props.gl18*`, `special.mixSkills`), so both are
  writable from captured data as well.
