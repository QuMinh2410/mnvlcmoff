# Hoa Sơn Luận Kiếm protocol (cross-server Luận Kiếm Đài)

Read out of the original client, build `7c1bebf98598`. Outbound opcodes come from the `To` map in
`main.js`, inbound ones from `xo` next to it; both sit inside the module the client registers as
`a97({ name: "hslk", ... })`. The body layouts are the reader functions declared in the same block
(`v$`, `T$`, `x$`, `_$`, `C$`, `E$`, `S$`, `A$`) plus the two cannon readers it imports out of
`chunk-7OQ5SQ62.js` (`D` and `g`, shared with Bang Chiến). Recover them with
`node server/scripts/decode-chunk.cjs <chunk.js>`; see `docs/CLIENT-CHUNKS.md` for the method.

The mobile skin is `m-hslk-U5BEY7HC.js` (205 strings). Like the Liên Đấu panel it carries no packet
ids at all — it only talks to the shared module over the `hslk:*` bus events (`hslk:m-lines`,
`hslk:m-hoi`, `hslk:m-hud`, `hslk:state`, `hslk:rank`, `hslk:my-rank`, `hslk:conquer`) and reuses
`arena:bag-open` / `arena:rules` for the two buttons that open the Liên Đấu bag and the rules window.

Text lives in **two** tables: `resolved-data/client-data/hslk.json` (41 entries, fetched as
`data/hslk.json`) and `resolved-data/client-data/arena.json`, which carries the schedule, the rank
board column header and the end-of-session rules. All integers are big-endian, like the rest of the
protocol (`network/codec.cjs`); `str` is `u16 length` + UTF-8 bytes.

## Constants recovered with the opcodes

| client symbol | value | meaning |
|---|---|---|
| `cy` | 20197 | the battlefield scene, `kuafulunjiantai`, 160×160 |
| `g$` / `b$` | 1680 / 29 | NPC + function that turns a click into C2600; NPC 1680 is "Ngự Sứ" in 20002 Tương Dương |
| `nu` | `{1763: 501, 1764: 502}` | cannon NPC → ammo kind; the same two kinds Bang Chiến uses (`T` = `{1761: 501, 1762: 502}`) |
| `k$` | `{22401:1, 22301:2, 22201:3, 22101:4}` | sword monster cfgId → sword type |
| `i8t` | 1 … 4 | Thần / Thiên / Địa / Nhân (`#轩辕神剑` … `#轩辕人剑`) |
| `y$` | `{1:13, 2:14, 3:15, 4:12}` | sword type → minimap marker `ui.map.cutline.<n>` |
| `wC` | `{10131, 10133, 10135, 10137}` | avatar ids in a player's `look` that mark them as carrying a sword |
| `w$` | `mid10123` … `mid10126` | the four sword props the client preloads on entering 20197 |
| `vC` / `TC` | 2 / 3 | the two S2621 `kind` values that carry a `leaderLine` string |
| `xC` | 3 | tiles: how close you must stand to a sword to pull it |
| `Qlt` | 2 | tiles: how close the client walks you to a cannon (it accepts `Qlt + 1`) |
| `Jlt` | 1 | tiles: how close to the exit portal the "leave this map?" dialog pops |
| `I$` | 15000 | ms the client keeps an interact intent alive, and the lock bar's own auto-hide |
| `Zlt` | 500 | ms between name-style refreshes inside 20197 |
| `M$` | 25 | pixels per tile when placing the minimap sword markers |
| `jlt` | 4 | `activity:banner` kind that opens the Hoa Sơn tab |
| `su` | 100 / 150 / 200 / 250 / ∞ | line population thresholds → `[Thường] [Khá] [Bận] [Đông] [Đầy]` |
| `L$` | `data/hslk.json` | the text table |

The four sword models come from `resolved-data/client-data/target.json` (`monsters`, cfgId → model):
22401 → 4778, 22301 → 4777, 22201 → 4776, 22101 → 4775.

## Client → server — 2600 … 2610 (`To`)

| id | name | body | meaning |
|---|---|---|---|
| 2600 | Lines | — | ask for the battlefield list (NPC 1680 func 29, or the "Đến Luận Kiếm Đài" button) |
| 2601 | Ask | `u8 line` | "I picked this line" — the server answers with the confirmation dialog |
| 2602 | Enter | `u8 line` | the player accepted the dialog; transfer me in |
| 2603 | Pull | `u32 objectId` | rút Hiên Viên Kiếm — the object id of the sword entity |
| 2604 | CannonInfo | `i32 npcCfgId` | open / refresh the cannon panel |
| 2605 | CannonBuy | `i32 npcCfgId` · `i32 count` | buy `count` shells (the panel's price argument is display-only and is **not** sent) |
| 2606 | CannonFire | `i32 npcCfgId` · `i16 x` · `i16 y` | fire at a tile picked on the panel's own map image |
| 2607 | Rank | `str filter` | open the Hoa Sơn tab of the Chinh phục window; this build always sends `''` |
| 2608 | MyRank | — | my own standing, sent right after C2607 |
| 2609 | Honor | — | declared in `To`, **never sent by this build** |
| 2610 | Leave | — | the player confirmed the "Đồng ý rời khỏi bản đồ?" dialog near the exit portal |

- The `hslk:conquer` handler sends C2607 with `''` and then C2608. Without a reply to each, the Hoa
  Sơn tab stays blank. When the client is already connected to a cross-server host it short-circuits
  both locally and sends nothing.
- C2603 is reached two ways: a click on a sword inside range fires immediately; a click out of range
  starts an approach to `xC = 3` tiles and fires when the walk ends (timeout `I$ = 15 s`).
- C2606's `x`/`y` are **tile** coordinates, derived from a click on the 400 px panel map
  (`tx = round(mx * sceneW / 400)`). The panel refuses to fire until S2626 has arrived.
- The client overrides `canAttack` to `false` for anything whose cfgId is in `k$`, so swords can only
  be taken with C2603, never attacked.

## Server → client — 2620 … 2630 (`xo`)

| id | name | body | reader |
|---|---|---|---|
| 2620 | Lines | `u8 n` · n × (`u8 id`, `str name`, `i32 pop`) | `v$` |
| 2621 | Confirm | `u8 line` · `u8 kind` · *if kind ∈ {2,3}*: `str leaderLine` | `T$` |
| 2622 | Hud | see below | `x$` |
| 2623 | Guilds | `u8 n` · n × (`i32 id`, `str name`) | `_$` |
| 2624 | State | `u8 inLine` · *if inLine*: `u8 line`, `str name`, *optional* (`i16 x`, `i16 y`) | `C$` |
| 2625 | Lock | `u8 on` · *if on*: `i16 seconds`, `str text` | `E$` |
| 2626 | CannonInfo | `i32 npcId` · `i32 ammo` · `i32 damage` · `i16 miss` · `i16 scope` · `i32 count` · `i32 price` | `D` |
| 2627 | CannonBuy | — (empty body) | `() => ({})` |
| 2628 | CannonResult | see below | `g` |
| 2629 | Rank | `u8 _` · `u8 my` · `u8 n` · n × row | `S$` |
| 2630 | MyRank | `u8 onRank` · `u8 count` | `A$` |

### 2621 Confirm (`T$`)

`kind` picks which dialog the client draws, and only kinds 2 and 3 read the trailing string:

| kind | dialog |
|---|---|
| 1 (anything else) | "Đồng ý vào Luận Kiếm Đài liên server?" / Đồng ý / Hủy |
| 2 | "Chiến trường Bang chủ đang có mặt: `<leaderLine>`" + "Bạn xác nhận không chơi cùng chiến trường với bang chủ?" + the EXP formula, buttons Đồng ý vào / Chọn lại |
| 3 | "Bang chủ đã đến Luận Kiếm Đài liên server: `<leaderLine>`" + the five-line pitch + "(Chỉ từ cấp 60 trở lên…)", buttons Truyền tống giúp / Không cần |

Choosing "Chọn lại" or "Không cần" re-sends C2600, so the line list must still be answerable.

### 2622 Hud (`x$`)

```
i16 swordRate      // EXP coefficient of the Hiên Viên Kiếm this player's guild holds
str holder         // name of that sword's carrier, '' when the guild holds none
i16 zoneRate       // EXP coefficient of the tile the player stands on
f64 expPerSecond
i32 seconds        // time already spent in the Luận Kiếm Đài
u8  n
n × ( u8 type, i16 x, i16 y, u8 held )
```

The sword rows only drive the minimap markers (`y$` picks the icon); `held` hides nothing, it is read
and used for styling. The rules panel the HUD draws
(`KuaFuLunJianGuiZheCanvas#跨服论剑规则`) recomputes the per-second EXP itself as
`level × level × swordRate × zoneRate`, so `expPerSecond` is never displayed — but the formula it
prints is the captured one, spelled out in `hslk.json`:

> `#等级*等级*所在帮会持有轩辕剑经验倍数*所处论剑台位置经验倍数` →
> "Đẳng cấp\*Đẳng cấp\*Số lần Exp của bang đang giữ Hiên Viên Kiếm\*Số lần Exp tại vị trí Luận Kiếm Đài"

and its first two lines are the two income sources:

> "Mỗi giây trong bản đồ sẽ nhận được kinh nghiệm / Đánh bại người chơi khác được điểm Danh Vọng"

### 2623 Guilds (`_$`)

The guilds that currently hold a sword. The client keeps only the names, strips the `[tag]` prefix
off every nearby player's guild tag and paints matching players with the ally name style. Sending an
empty list clears the highlight.

### 2624 State (`C$`)

`inLine = 0` ends the packet; the client tears the whole HUD down. When `inLine = 1` the trailing
`i16 x` / `i16 y` pair is optional (`if (left >= 4)`) and is the **exit portal's tile**: walking
within `Jlt = 1` tile of it, and then stopping, pops the "Đồng ý rời khỏi bản đồ?" dialog whose
confirm button sends C2610. Negative coordinates mean "no portal", which disables the dialog.

### 2625 Lock (`E$`)

A labelled progress bar with its own countdown; the client hides it `15 s` after the deadline
regardless, and suppresses the exit dialog while it is visible. It is the pull channel bar.

### 2628 CannonResult (`g`)

```
u8 ok
  ok = 0 → str text                      // refusal, shown as an error notice
  ok = 1 → i32 ammo                      // must equal the open panel's ammo kind or the fx is skipped
           i16 x   i16 y                 // where the shell actually landed
           i16 _                         // read and discarded
           u16 n  n × str name           // hurt
           u16 n  n × str name           // killed
```

`damage` in S2626 is a **percentage of max HP**: the panel renders it through
`Banghui_GongchengGongchengchePanelMediator#减生命百分比` → "Giảm $0% SL tối đa". `miss` and `scope`
are both printed in tiles ("ô"). S2627 carries no body at all — the client shows
"购买炮弹成功" and immediately re-sends C2604.

### 2629 Rank (`S$`) / 2630 MyRank (`A$`)

```
u8 _               // read and discarded
u8 my              // my own rank
u8 n
n × ( i32 id, str name, str server, i16 level, str rate, i32 score, u8 line, i32 assists, i32 best )
```

`arena.json`'s `KuafuLunjianCanvas#战场` is the column header and fixes the first six:
"CT / Tên / Máy chủ / Cấp / Tỉ lệ / Danh Vọng" — so `line` is the battlefield column, `rate` a
**string** (not a number, unlike S928's `i32`) and `score` what the board sorts by. The detail card
`KuafuLunjianCanvas#所属区服角色名` adds "Thuộc server / Tên / Cấp / Số lần thắng", which is where
`best` and `assists` land; this server maps `assists` → pulls taken and `best` → sessions finished
holding a sword. S2630's `count` is the number of **Lệnh Bài Vinh Dự** claimable today
(`KuafuLunjianCanvas#今日可领取`).

## Captured behaviour worth copying

- **Level and schedule**: `arena.json` `KuafuLunjianCanvas#等级60级以上` =
  "Cấp 60 trở lên, 21:00-22:00 thứ Hai và thứ Năm hàng tuần có thể tham gia Hoa Sơn Luận Kiếm liên
  server", confirmed by `hslk.json` "#（只有60级以上可以进入跨服论剑台）". Note the Vietnamese
  localisation says **thứ Hai and thứ Năm** (Monday/Thursday).
- **End of a session**: `KuafuLunjianCanvas#在跨服战活动结束时1` — whoever holds **Hiên Viên Thần
  Kiếm** at the whistle becomes "Thiên Hạ Đệ Nhất" of the battlefield and keeps the title until the
  end of the next session; ranked players get Lệnh Bài Vinh Dự by rank and must claim before 24:00.
- **Two income sources**: EXP every second in the map, Danh Vọng Luận Kiếm for beating other players.
- **EXP is positional**: `zoneRate` exists as its own coefficient in the captured formula.
- **The cross-server bag is shared with Liên Đấu**: the HUD's three buttons emit `arena:rules` and
  `arena:bag-open`, and `KuafuLunjianBackpack#跨服战场` is the bag header
  ("Chiến trường liên server / Exp nhận được / Danh vọng / Đồng"). Everything earned therefore lands
  in the same package arena's C909 pays out ("#竞技收益已全部进入跨服包裹，返回原服后可领").
- **Win rate clears weekly**, Monday 00:00 (`#胜率每周一0:00准时清空`), the same reset arena uses.
- **The registrar is NPC 1680 "Ngự Sứ" (nickname "Thành Chiến")** at (131, 15) in scene 20002
  Tương Dương — present in `resolved-data/scene/20002.json`.
- **The scene really is walkable**: `resolved-data/map/kuafulunjiantai.vmap` exists, 13 955 of the
  25 600 tiles are open in a diamond, so `landingPoint()` works and players can be transferred in.
  The scene already contains NPC 1763 "Nỏ Pháo Chiến Trường" (142, 73), NPC 1764 "Hỏa Pháo Chiến
  Trường" (14, 74) and portal 1301 at (17, 42) back to 20002.

## From community documentation of the original — NOT captured

The official site never published the scoring formula; it promised an update that no longer exists.
Everything in this section comes from community write-ups of the original game and is used only as
the **shape** of the system. None of it is client data, and none of it should ever be presented as
such.

- Four Hiên Viên swords stand at the **four corners of the map**.
- **Holding a sword ("giữ kiếm") is what accrues the accumulated points**, cumulative across
  sessions — not kill count. This is consistent with the captured C2603 `Pull` op and with the
  `assists` / `best` columns of S2629, but the client never states it.
- On the **28th of each month the top 8** by accumulated points enter a final; ties are broken by
  wins that month, then by total time in the battlefield over the season.
- Swords are kept ("mang về máy chủ thật").
- Entry also required a **mount of Viêm Báo or higher**, registered at the Ngự Sứ NPC.
- Some zones pay more EXP than others (the captured formula has a `zoneRate`; its shape is not).

## What is local balance in `server/src/gameplay/huashan.cjs`

The original curves live on the cross-server backend, so none of them are in the client. Everything
numeric below is **sampled local balance**, declared field by field in the `"source"` array at the
top of `server/data/huashan.json` and overridable through `options`:

- `swords[].x/y` — the four diamond tips, all verified walkable in `kuafulunjiantai.vmap`:
  Thần (80, 20) bắc, Thiên (150, 74) đông, Địa (80, 130) nam, Nhân (8, 74) tây.
- `swords[].entityId` 760001…760004 — a free AOI id range (monsters use `10000000 + scene*1000`,
  wild mounts 710001+, the training dummy 500001).
- `swords[].expRate` 5 / 4 / 3 / 2 and `swords[].score` 4 / 3 / 2 / 1.
- `zones` — Chebyshev rings around (80, 75): radius 12 → ×4, radius 30 → ×2, else ×1.
- `balance.expScale` 0.005. The captured formula is applied verbatim and then scaled, because this
  server's level curve is a local formula (`progression.cjs`) and not the original's; at level 60 the
  unscaled formula would be a level per second.
- `balance.pullMs` 5000 / `pullStealMs` 8000 (a sword someone has already carried is slower to lift),
  both clamped to the client's own 15 s lock-bar auto-hide.
- `balance.killScore` 2, `killPrestige` 3, `holdPrestigePerMinute` 2.
- `balance.cannonCooldownMs` 6000, `cannonMaxBuy` 99, `ammoCap` 200.
- `cannons[].damage / miss / scope / price` — 12 % / 2 / 3 / 20 000 đồng for the Nỏ Pháo,
  20 % / 4 / 5 / 50 000 đồng for the Hỏa Pháo. Only the *units* are captured.
- `honorByRank` — rank 1 → 10, ≤3 → 6, ≤8 → 4, ≤20 → 2 Lệnh Bài Vinh Dự a day.
- `serverName` / `lineName`, `balance.pageSize` 20, `hudEveryMs` 2000, `stepMs` 250.

## No instancing, and one local roster

`docs/ARCHITECTURE.md` §8: one process, one instance per scene. The module therefore hosts **one
battlefield at a time, fought in the shared scene 20197**, and S2620 always offers exactly one line.
Two further consequences:

- **The cross-server aspect is collapsed to the single local roster.** There is no second server to
  match against, so S2629's `server` column is a constant (`data.serverName`) and the client's own
  `xserver` module is never driven from here. The `kind = 2 / 3` variants of S2621 — "your guild
  leader is on another line" — can never trigger, so the module only ever sends `kind = 1`. They are
  documented above because the client reads them, not because they are reachable.
- **The 28th-of-the-month top-8 final is not hosted.** Running an 8-player bracket needs a private
  copy of the map. What survives is the ordering that final would seed from: the rank board sorts by
  accumulated score, then this season's wins, then `seasonMs`, and the season rolls on the 28th.

Kill scoring is not self-contained either: the module exposes `kill(killerWs, victimWs)` for the
coordinator to call from gameplay's PvP death path, and `hurt` for the cannon to apply damage.
Without those two the HUD still runs, EXP and sword score still accrue, and the cannon still answers
S2628 with empty hurt/dead lists so the panel's explosion animation plays.

Two more deliberate gaps:

- **The carried-sword appearance is applied.** The client spots a carrier by one of the avatars
  `10131 / 10133 / 10135 / 10137` in look **kind 1** — that kind is `chunk-IHQ6HGSG`'s first look
  constant (`_ = 1`), which is what main.js's carrier check `wC` reads. `appearance.cjs` pushes it from
  `role.huashan.sword` through `huashan.json`'s `swords[].look`, and clears the slot when the sword is
  put down.
- **C2609 Honor is implemented but unreachable from this build.** It claims the day's Lệnh Bài Vinh
  Dự, records them on the role and re-sends S2630. Set `options.honorItem` and pass `grant` to turn
  the claim into a real item once its id turns up.

## No quest gate

The original registered the player at the Ngự Sứ NPC and, per the community write-ups, required a
mount of Viêm Báo or higher. Standing owner rule for this server: "Không cần hoàn thành nhiệm vụ vẫn
access được." So:

- The **level 60 gate stays** — it is captured, and it is the progression worth keeping.
- The **open hours stay** — also captured.
- The **mount requirement is a configurable option defaulting to OFF** (`requireMount: false`,
  `minMountModel: 12512`), because it is community-sourced and would otherwise lock players out of a
  system they have no other route into. Viêm Báo is `mount-models.json` 12512 / 12522 / 12532 /
  12542, hence the threshold.
- **Costs stay**: cannon shells are paid for in đồng.
- Nothing requires a completed quest or a cleared dungeon.

## Integration checklist

What the coordinator has to wire up for `server/src/gameplay/huashan.cjs`.

**1. Factory deps** — `require('./huashan.cjs')({ … })`:

| dep | required | what for |
|---|---|---|
| `send` | yes | the usual `send(ws, id, fn)` |
| `clients` | yes | the online set; used for "is this socket still up" |
| `roles` | yes | `() => db.roles`, for the rank board and the guild scan |
| `save` | yes | called after every mutation |
| `world` | no | adds/removes the four sword entities; without it the swords exist server-side only and no client ever sees them |
| `transfer` | no | `(ws, sceneId) => boolean`, the same `transferScene` arena takes |
| `guildOf` | no | `role => guildData`; the default scans `roles()` for `guildData.members`, exactly what `guild.cjs` stores |
| `earn` | no | `(role, {exp, prestige})`. **Pass this**: `role => arena.state(role).pending` is where the original puts the income. Default credits EXP straight to the character via `progression.reward` and parks the danh vọng on `role.huashan.prestige` |
| `hurt` | no | `(ws, targetWs, amount) => died`, from gameplay's combat path; without it the cannon hits nobody |
| `maxHp` | no | `ws => gameplay.stats(ws.role).hp`; the cannon's `damage` is a percentage of it. Default `1000 + (level-1)*40` |
| `grant` | no | `(role, itemId, count)`, only for `options.honorItem` |
| `now`, `random` | no | test seams, default `Date.now` / `Math.random` |
| `options` | no | overrides for the sampled balance block, plus `requireMount` / `minMountModel` / `honorItem` |

Returned surface: `handle(ws, id, b)`, `login(ws)`, `tick()` (self-throttled to 250 ms; safe to call
from the per-socket gameplay tick), `logout(ws)`, `kill(killerWs, victimWs)`, `state(role)`,
`inLine(ws)`, `lines(ws)`, `registrar`, `scene`, `opcodes`.

Wire `handle` into the dispatch chain in `gameplay.cjs` next to `arena`/`guild`, `login` into the
post-login sequence, `tick` into the 50 ms loop, `logout` into the disconnect path, and `kill`
wherever `arena.kill` is already called. NPC 1680's function 29 needs no server work: the client
turns that click into C2600 on its own.

**2. `validate()` in `network/codec.cjs`** — fixed inbound body sizes (a mismatch closes the socket,
so these must be added):

| packet | bytes |
|---|---|
| 2600 | 0 |
| 2601 | 1 |
| 2602 | 1 |
| 2603 | 4 |
| 2604 | 4 |
| 2605 | 8 |
| 2606 | 8 |
| 2608 | 0 |
| 2610 | 0 |

`module.exports.SIZES` on the module is this same table, so `codec.cjs` can import it the way it
already imports `arena.cjs`'s:

```js
const huashanSizes = require('../gameplay/huashan.cjs').SIZES;
// ... then spread it into systemSizes alongside arenaSizes.
```

**2607** carries a `str`, so it has no fixed size and no `SIZES` entry; `handle` checks
`b.readUInt16BE(0) + 2 === b.length` itself and throws `huashan rank length`. Add the same check to
`validate()` only if you want the socket closed on a malformed one — the module already refuses it.
**2609** is never sent by this build and is swallowed without reading a body, so it needs no entry.

**3. Role fields an admin panel would edit** (all under `role.huashan`, created by `state(role)`):

| field | type | meaning |
|---|---|---|
| `score` | int | accumulated points this season — the S2629 "Danh Vọng" column and the board's sort key |
| `season` | int | `YYYYMM` key of the 28th-to-27th season the counters belong to |
| `wins` | int | sessions finished holding a sword — the S2629 `best` column and the final's first tie-break |
| `runs` | int | sessions entered; the S2629 `rate` string is `floor(wins/runs × 100) + '%'` |
| `seasonMs` | ms | total time in the battlefield this season — the final's second tie-break |
| `pulls` | int | successful pulls this season — the S2629 `assists` column |
| `line` | int | battlefield line last entered (`u8`, always 1 here) |
| `sword` | int | sword type held at the last whistle, 0 none — the kept sword |
| `champion` | ms | when the role last ended a session holding Thần Kiếm ("Thiên Hạ Đệ Nhất") |
| `prestige` | int | danh vọng parked here when no `earn` dep is wired |
| `honor` | int | Lệnh Bài Vinh Dự claimed in total |
| `honorDay` | int | `YYYYMMDD` of the last honor claim |
| `ammo` | object | cannon shells owned, `{ "501": n, "502": n }` |

Useful admin actions on top of those: grant/clear `score`, clear `champion`, zero `ammo`, and reset
`season` to force a fresh season. Keep validation and Vietnamese `AdminError` messages in
`admin/actions.cjs`, as with every other character edit.
