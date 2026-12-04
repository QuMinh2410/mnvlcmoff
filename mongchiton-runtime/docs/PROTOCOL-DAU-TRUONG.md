# Đấu trường protocol (Liên Đấu 3vs3 / Chinh phục)

Read out of the original client, build `7c1bebf98598`. Outbound opcodes come from the `arena`
store in `main.js` (the `al9(acR[...], w => ...)` calls inside `Xit()`); inbound layouts come from
the reader functions `main.js` imports out of `chunk-YGQD45YV.js` (`Xi`, `Ui`, `Wi`, `Gi`, `Ki`,
`Ji`, `Zi`, `Ot`). Recover both with `node server/scripts/decode-chunk.cjs <chunk.js> 12000`; see
`docs/CLIENT-CHUNKS.md` for the method.

The panel chunk is `m-lien-dau-VTYN6X4F.js` (311 strings). It only draws the mobile skin and talks
to the shared module over the `arena:*` bus events (`arena:m-lop`, `arena:m-san`, `arena:open`,
`arena:bag-open`, `arena:rules`, `arena:shop`, `arena:prestige`, `arena:queue`, `arena:state`,
`arena:info`), so it carries no packet ids at all. `chunk-L56EC6FA.js` holds the `Chinh phục`
window (`ConquerWindow`) and `chunk-YGQD45YV.js` holds both the opcode maps and every reader.

Panel text lives in `resolved-data/client-data/arena.json` (`text`, 123 entries), which the client
fetches as `data/arena.json`. All integers are big-endian, like the rest of the protocol
(`network/codec.cjs`); `str` is `u16 length` + UTF-8 bytes.

## Constants recovered with the opcodes

| client symbol | value | meaning |
|---|---|---|
| `wq` | 1 | the activity kind the client stamps into C900 / C901 |
| `M` / `j` | 1 / 2 | team yellow (`#黄队`) / team blue (`#蓝队`) |
| `Ht` / `jt` / `Ft` | 0 / 1 / 2 | result `mine`: thua / thắng / hòa |
| `Pt` / `Ft` | 1 / 2 | Confirm roster `state`: đồng ý / từ chối (0 = chưa trả lời) |
| `B` … `dt` | 400 … 429 | the cross-server bag's 30 slots (client `ut(slot)`) |
| `$t` / `ct` | 2 / 6 | C910 destinations: hành trang / túi liên đấu |
| `Yt` / `Dt` | 20215 / 20222 | the two arena scenes `Objects.inArena()` accepts |
| `qit` | 20197 | the Hoa Sơn Luận Kiếm line scene |
| `Wit` / `$it` | 20002 / 1680 | scene + NPC the `Đến Luận Kiếm Đài` button travels to |
| `Nf.arena` | 20 | minimum level |
| `Kit` | 2 | `activity:panel` id that opens the Chinh phục window |
| `ConfirmPanel` timer | 15 | seconds the accept/decline panel counts down on its own |

## Client → server — 900 … 910 (`acR` = `Yi`)

| id | name | body | meaning |
|---|---|---|---|
| 900 | Register | `u8 kind` (always 1) | báo danh / huỷ báo danh |
| 901 | Reply | `u8 kind` · `u8 agree` | answer the Confirm panel |
| 902 | Capture | `u32 objectId` | chiếm cờ (flag battlefield only) |
| 903 | Charm | `u32 objectId` | pick up a charm object |
| 904 | Exit | — | `Thoát thi đấu` / close the result panel |
| 905 | Rank | `u8 page` | request one page of the DV Luận Kiếm board |
| 906 | MyRank | — | request my own board standing |
| 907 | Top10 | — | declared in `acR`, **never sent by this build** |
| 908 | Bag | — | refresh the Túi Liên Đấu |
| 909 | Claim | — | `Nhận lợi ích` — pay the cross-server package out |
| 910 | BagMove | `i16 from` · `u8 toBag` · `i16 toSlot` | move an item between bag 2 and bag 6 |

- Opening the `Chinh phục` window sends C905 with page 1 and then C906; opening the Túi Liên Đấu
  sends C908. Without a reply to each, the matching part of the panel stays blank.
- `toSlot` 0 in C910 means "first free slot"; the client sends it from the `Chọn nhanh` batch mode
  and from a drop onto the normal bag.
- While a player is registered the client gates six packets behind a confirmation dialog
  (`Fit` = 1901 line change, 421 invite, 424 leave, 425 kick, 426 change leader, phó bản start),
  because any of them cancels the whole team's registration. That is client-side only; the server
  should still drop registration when a player's team changes.

## Server → client — 920 … 937 (`acS` = `qi`)

| id | name | body | reader |
|---|---|---|---|
| 920 | Confirm | see below | `acV` = `Xi` |
| 921 | Status | `u8 on` · if `on`: `i16 seconds` | inline |
| 922 | CaptureBar | `u8 seconds` | inline |
| 923 | CaptureResult | `u8 ok` · if `!ok`: `str reason` | inline |
| 924 | InfoFlag | Info, `flagMap = true` | `acW(r, true)` = `Ui` |
| 925 | ResultFlag | Result, `flagMap = true` | `acX(r, true)` = `Wi` |
| 926 | Flags | `u8 n` · n × (`u32 id`, `i32 monsterId`, `u8 owner`, `i16 x`, `i16 y`, `str name`, `i32 model`) | `acY` = `Gi` |
| 927 | InfoPk | Info, `flagMap = false` | `acW(r, false)` |
| 928 | ResultPk | Result, `flagMap = false` | `acX(r, false)` |
| 929 | Team | `u8 team` (0 = leave the arena) | inline |
| 930 | Charm | `u32 id` · `i32 monsterId` · `i16 x` · `i16 y` · `str name` · `i32 model` | `acZ` = `Ki` |
| 931 | CharmGone | `u32 id` | inline |
| 932 | Rank | `u8 pages` · `u8 myRank` · `u8 n` · n × (`i32 id`, `str name`, `i32 score`, `i16 rank`) | `ad0` = `Ji` |
| 933 | MyRank | `u8 onRank` · `u8 count` | inline |
| 934 | Bag | see below | `ad1` = `Zi` + `ag7` = `I` + `ag6` = `T` |
| 935 | — | — | gap in `acS`; nothing is registered for it |
| 936 | Prestige | `i32 value` | inline |
| 937 | Countdown | `u8 seconds` | inline |

### 920 Confirm (`Xi`)

`u8 kind` · `str leader` · `i32 level` · `str guild` · `u8 party` · `u8 head` ·
`u8 n` · n × (`str name`, `i32 level`, `u8 party`, `u8 state`)

`head` picks the avatar image, `party` indexes the môn phái name table (`oi`). The 15 s countdown
in the panel is the client's own timer and is not driven by a packet.

### 924 / 927 Info (`Ui`, two `Ot` blocks)

Each `Ot` block is `i32 score` · `u8 objective` · `u8 n` ·
n × (`str name`, `i32 kills`, `i32 deaths`, **`i32 flags` only when `flagMap`**, `u8 online`).

The packet is yellow block, blue block, then `i16 remain` (seconds) · `i32 expPerMin` ·
`i32 zqPerMin`. `flagMap` is decided purely by which opcode carried it: 924 renders the
"占旗" (chiếm cờ) wording and the minimap flag markers, 927 the "杀人" (đánh bại) wording.

### 925 / 928 Result (`Wi`)

```
u8 n
n × ( str name, u8 team, [i32 flags only when flagMap], i32 rate, i32 kills, i32 deaths, u8 _ )
i32 yellowScore
i32 blueScore
u8 winner            // only when !flagMap; flag mode derives it from the two scores
u8 mine              // 0 thua / 1 thắng / 2 hòa
f64 exp   f64 expDay  f64 expMax
i32 zq    i32 zqDay   i32 zqMax
i32 sw    i32 swDay   i32 swMax
```

`rate` is printed as `floor(rate / 100)%`, so it is a win rate in hundredths of a percent. The
trailing `u8 _` per row is read and discarded by the client. The reward triplets are
"Trận này / Hôm nay / Giới hạn hôm nay" for kinh nghiệm, chân khí and DV Luận Kiếm.

### 934 Bag (`Zi`)

`u8 line` · `f64 exp` · `i32 prestige` · `i32 copper` · `i16 zhenqi` ·
`u16 n` · n × item · *optional* couple trailer

The item body is the standard inventory item instance (`ag7` = `I` in `chunk-LTSCT4IL.js`), which is
byte-for-byte what `inventory.writeItem` already produces. The client keeps only items whose slot is
in 400…429. The couple trailer (`ag6` = `T`) is `u16 n` · n × (`i16 slot`, `str husband`, `str wife`,
`f64 at`) and is skipped when no bytes remain, so a server with no married gear can simply end the
packet after the items. `zhenqi` being `i16` caps the displayed chân khí at 32767.

## Captured behaviour worth copying

- **Open hours and level** come from the text table: `#LienDauGio` =
  "Cấp 20 trở lên, 01:00-02:00, 09:00-12:00, 14:00-17:00 và 22:30-23:30 hàng ngày", matching
  `Nf.arena = 20`.
- **Leaving early is punished**: `#分出胜负前强制退出者未来1小时内将无法再次进场` — one hour before
  the player may enter again.
- **DV Luận Kiếm clears weekly**, Monday 00:00 (`#胜率每周一0:00准时清空`), and unclaimed gifts
  refresh at 06:00 (`#Reset6h`).
- **Top 10 reward**: the `ht` template in `chunk-L56EC6FA.js` reads "Top 10 nhận 2 Thông Tím mỗi
  ngày, gửi qua thư khi chốt bảng", which is what S933's `count` field feeds.
- **The board score** is the DV Luận Kiếm earned this week (`#本周曾获论剑声望`), not a rating.
- **Everything earned lands in the cross-server package first**
  (`#竞技收益已全部进入跨服包裹，返回原服后可领`); C909 is what moves it onto the character.

## What is local balance in `server/src/gameplay/arena.cjs`

The original reward curves and matchmaking live on the cross-server backend, so none of them are in
the client. The module's `balance` object is a local formula, flagged as such in the source and
overridable through `options`:

- `perSide 3`, `matchMs 600000`, `warmup 5`, `matchEvery 10000`, `resultMs 60000`
- `expPerLevel 50`, `qiPerLevel 5` → the `expPerMin` / `zqPerMin` the HUD shows
- `killScore 1`, `killPrestige 2`, `winPrestige 20`, `consolePrestige 8`
- `dailyMatches 6` → the `*Max` daily caps in S928 are derived from it
- queue handling after a refusal (refuser out, everyone else stays queued) is a local choice

## No instancing

`docs/ARCHITECTURE.md` §8: one process, one instance per scene. A real 3v3 arena is a private copy
of scene 20215 per match, and the server cannot create one. The module therefore runs **one match at
a time, fought in the shared scene 20215**; further registrations wait in the queue. Two
consequences:

- The flag battlefield (S924 InfoFlag, S926 Flags, S930 Charm, C902 Capture, C903 Charm, scene
  20222) is not hosted at all. C902/C903 answer S923 with `ok = 0` and a Vietnamese reason so the
  client's capture bar closes instead of hanging. S924/S925/S926/S930/S931 are documented above but
  never sent.
- Kill scoring is not self-contained: the module exposes `kill(killerWs, victimWs)` for the
  coordinator to call from gameplay's PvP death path. Without that call the HUD still runs and the
  match still ends on its timer, with a 0-0 draw.

## Hoa Sơn Luận Kiếm is a different protocol

The same `Chinh phục` window has a second tab, and its rows come from a sibling system, not from
these opcodes. Recovered from `main.js` for whoever implements it next:

- C `To`: Lines 2600, Ask 2601, Enter 2602, Pull 2603, CannonInfo 2604, CannonBuy 2605,
  CannonFire 2606, Rank 2607 (`str ''`), MyRank 2608, Honor 2609, Leave 2610
- S `xo`: Lines 2620, Confirm 2621, Hud 2622, Guilds 2623, State 2624, Lock 2625, CannonInfo 2626,
  CannonBuy 2627, CannonResult 2628, Rank 2629, MyRank 2630
- S2629 (`S$`): `u8 _` · `u8 my` · `u8 n` · n × (`i32 id`, `str name`, `str server`, `i16 level`,
  `str rate`, `i32 score`, `u8 line`, `i32 assists`, `i32 best`); S2630 (`A$`) is the same
  `u8 onRank` · `u8 count` as S933.
- Its text table is `data/hslk.json`.

`arena.cjs` deliberately does not claim 2600…2630: `server/src/gameplay/huashan.cjs` owns that range
now, and `docs/PROTOCOL-HOA-SON.md` carries its full field tables.

## Integration checklist

**Factory deps** (`server/src/gameplay/arena.cjs`, module-factory style):

```js
require("./arena.cjs")({
  send, clients, roles, save,
  writeItem: gameplay.inventory.writeItem,   // same dep ranking.cjs takes
  snapshot:  gameplay.inventory.snapshot,    // after a C910 move touches the normal bag
  self: gameplay.self, sheet: gameplay.sheet, resources: gameplay.resources,  // after C909
  transfer: transferScene,                   // (ws, sceneId) => boolean
  now: () => Date.now(),                     // injected so tests can drive the open hours
  options: {},                               // overrides for the local balance block
})
```

Returned surface: `handle(ws, id, b)`, `login(ws)`, `tick()` (self-throttled to 250 ms; safe to call
from the per-socket gameplay tick), `logout(ws)`, `kill(killerWs, victimWs)`, `state(role)`,
`inArena(ws)`, `opcodes`.

Wire `handle` into the dispatch chain in `gameplay.cjs` next to `social`/`guild`, `login` into the
post-login sequence, `tick` into the 50 ms loop, and `logout` into the disconnect path.

**`validate()` in `network/codec.cjs`** — fixed inbound body sizes (a mismatch closes the
socket, so these must be added):

| packet | bytes |
|---|---|
| 900 | 1 |
| 901 | 2 |
| 902 | 4 |
| 903 | 4 |
| 904 | 0 |
| 905 | 1 |
| 906 | 0 |
| 908 | 0 |
| 909 | 0 |
| 910 | 5 |

907 is never sent by the client; `arena.cjs` swallows it without reading a body, so it needs no
entry. `module.exports.SIZES` on the module is this same table, so `codec.cjs` can import it instead
of copying the numbers.

**Role fields an admin panel would edit** (all under `role.arena`, created by `state(role)`):

| field | type | meaning |
|---|---|---|
| `line` | int | battlefield line shown in the Túi Liên Đấu header (`u8`, default 1) |
| `prestige` | int | DV Luận Kiếm held this week — the S932 board score and the S936 balance |
| `week` | int | Monday-00:00 timestamp the weekly reset compares against |
| `day` | int | `YYYYMMDD` of the 06:00 daily roll |
| `wins` / `runs` | int | this week's record; the S928 `rate` column is `floor(wins/runs × 10000)` |
| `lockedUntil` | ms | end of the one-hour forced-exit ban |
| `bag` | array | cross-server bag items, `{slot 400…429, id, count, dur, durMax}` |
| `pending` | object | unclaimed package: `{exp, prestige, copper, zhenqi}` |
| `today` | object | daily counters `{exp, qi, sw}` checked against the derived caps |

Useful admin actions on top of those: grant/clear `prestige`, clear `lockedUntil`, empty `bag` back
into the normal inventory, and zero `pending`. Keep validation and Vietnamese `AdminError` messages
in `admin/actions.cjs`, as with every other character edit.
