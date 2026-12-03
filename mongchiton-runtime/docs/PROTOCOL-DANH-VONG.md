# Danh vọng protocol (Thành Chiến and Luận Kiếm prestige shops)

Read out of the original client, build `7c1bebf98598`. The panel chunk
`m-danh-vong-CW2V4P5B.js` only decodes to CSS class names and the store method names it calls
(`shop`, `setList`, `setBalance`, `bought`, `buy`); the `prestige` feature module in `main.js`
owns the `socket.send` calls, and the store with the opcodes and the readers is
`chunk-BKKQ4JUS.js`. Recover both with `node server/scripts/decode-chunk.cjs <chunk.js> 12000`;
see `docs/CLIENT-CHUNKS.md`.

Where each piece lives:

| piece | location | symbol |
|---|---|---|
| outbound opcodes | `chunk-BKKQ4JUS.js` | `Lt = {ShopList: 0x870, ShopBuy: 0x871}` |
| inbound opcodes | `chunk-BKKQ4JUS.js` | `vt = {ShopList: 0x884, ShopBought: 0x885}` |
| sale ids | `chunk-BKKQ4JUS.js` | `v = 1` (Thành Chiến), `at = 2` (Luận Kiếm) |
| goods tabs | `chunk-BKKQ4JUS.js` | `O = 1`, `ct = 2`, `lt = 3`; labels in `pt` |
| buy-count clamp | `chunk-BKKQ4JUS.js` | `w = 0x3e7` (999) |
| "same list" flag | `chunk-BKKQ4JUS.js` | `xt = 0x1` |
| inbound readers | `chunk-BKKQ4JUS.js` | `Ot` (ShopList), `wt` (ShopBought) |
| request throttle | `main.js` | `Gst = 0x15e` (350 ms) |
| npc entry points | `main.js` | `qst = {30: 2, 31: 1}` (`npc:function` func → sale) |
| Vietnamese labels | `chunk-AU4XV7PM.js` | table `n` |

Balance data is `resolved-data/client-data/prestige.json` (`shop`, 30 rows). The client loads the
same file and uses it for the display fields, so the server only has to send ids and prices.

All integers are big-endian, like the rest of the protocol (`network/codec.cjs`).

## Shops and tabs

| sale | name | labels (`chunk-AU4XV7PM.js`) | how it is earned |
|---|---|---|---|
| 1 | Thành Chiến | "DV Thành Chiến" / "Thành chiến" | Công Thành Chiến Tương Dương, level ≥ 60 |
| 2 | Luận Kiếm | "DV Luận Kiếm" / "Luận Kiếm" | Hoa Sơn Luận Kiếm (cross-server), level ≥ 60 |

| goods | label |
|---|---|
| 1 | Trang bị (装备类) |
| 2 | Vật phẩm (商城道具类) |
| 3 | Loại khác (其他类) |

`prestige.json` carries `sale` and `type` on every row, so the server-side grouping is
`shop.filter(r => r.sale === sale && r.type === goods)`:

| sale / goods | row ids |
|---|---|
| 1 / 1 | 1–12 |
| 1 / 2, 1 / 3 | (empty) |
| 2 / 1 | 29–40 |
| 2 / 2 | 21, 22 |
| 2 / 3 | 24–27 |

The panel is opened client-side: `npc:function` with `func 30` opens sale 2 and `func 31` opens
sale 1, the character panel's shop button and the siege panel both emit `prestige:open {sale: 1}`,
and `arena:shop` opens sale 2. There is no "open shop" packet.

## Packets — C 2160 / 2161, S 2180 / 2181

| id | dir | body | meaning |
|---|---|---|---|
| 2160 | C | `u8 sale` · `u8 goods` · `u32 hash` | request a tab; `hash` is the client's cached list hash (0 when it has none) |
| 2161 | C | `i32 id` · `u16 count` | buy `count` of shop row `id` |
| 2180 | S | see below | tab contents + balance |
| 2181 | S | `u8 sale` · `i32 balance` · `i32 id` · `u16 count` | purchase confirmed |

**S2180 ShopList** (reader `Ot`):

```
u8  sale
u8  goods
i32 balance
u32 hash
u8  flags            -- bit 0 (xt) = "same", the client keeps its cached rows
if !same:
  u8  n
  n × ( i32 id · i32 item · i32 price )
  then, while the body has bytes left, one preview block per row in the same order:
    u8 bind · u8 quality · u8 nStars · nStars × u8 · u8 nOpts · nOpts × (u8 type, i32 val)
```

The preview block is what the hover tooltip shows for equipment rows. It is **optional**: the
reader breaks out as soon as `reader.left === 0`, so a body that ends after the rows is valid and
the client falls back to the item definition. The original equipment instances behind rows 1–12 /
29–40 were not captured, so `prestige.cjs` sends no preview blocks.

Balance plumbing is split by shop and does **not** come from S2180 alone:

- **Thành Chiến** rides on the character attribute packet **1210** (`a3e.Info`, reader `M`), whose
  twelfth field is `i32 prestige`:
  `u8 party · u8 head · str guild · str spouse · i32 achieve · i32 qi · i32 qiMax · i32 mp ·
  i32 mpMax · i32 pp · i32 ppMax · i32 prestige · u8 flag`.
  `gameplay.cjs`'s `info()` already writes this packet and currently hardcodes `i32(0)` there.
- **Luận Kiếm** arrives on the arena packet **936** (`qi.Prestige`, `0x3a8`), body `i32 value`,
  which the client forwards to the shop as `arena:prestige`.

Other client-side behaviour worth matching:

- The client throttles tab requests to one every 350 ms (`Gst`) and coalesces repeats, so a
  slower server answer is fine but every request must be answered or the list stays empty.
- The buy input is clamped to 1…999 and the Mua button is disabled when `price × count > balance`,
  so a server-side refusal is an error path, not the normal flow.
- `net:state === "closed"` clears the client's list cache, so hashes do not survive a reconnect.
- Both shops refuse to open while the player is on a cross-server host
  (`#跨服服务器中，禁用此功能`).
- The panel shows a red note: prestige is wiped every Monday at 00:00.

## Notes for the server module

- The list hash is the server's choice; the client only compares it with what it was given last.
  `prestige.cjs` uses FNV-1a over each row's `id`, `item` and `price`, and only answers `same`
  when the incoming hash is non-zero and matches.
- `u8 n` caps a tab at 255 rows; the captured table's largest tab is 12.
- All 18 distinct item ids in `prestige.json` (`102301`, `102302`, `107301`–`112301`,
  `121301`–`124301`, `9114`, `723281`, `3003`–`3006`) now have definitions in
  `server/data/original-items.json`, generated from this very table (name, icon, iconBig
  verbatim; `limitGrade 40` read out of the captured `desc`; the equip slot from the id prefix;
  only the stat magnitudes sampled). Once the coordinator splices that file into
  `inventory.cjs`'s `defs`, `inventory.grant` succeeds and the purchases work. Until then the
  module still refuses in Vietnamese without charging.
- Local balance, clearly labelled in the module: the weekly reset boundary uses UTC+7 (the same
  offset the mall's daily limits use). The level-60 gate inside `award()` comes from the client's
  own shop hint, not from a table — it is a level gate, not a quest gate, so it stays.
- `validate()` in `network/codec.cjs` must learn the fixed inbound sizes, or a mismatch closes the
  socket.

## Earning danh vọng

Neither Công Thành Chiến Tương Dương nor Hoa Sơn Luận Kiếm exists on this server, so nothing
earns danh vọng by playing. Where the original would have paid it out, and the **sampled** amount
`prestige.cjs` hands out for each (all local balance — no per-event table was captured):

| hook | sale | sampled | what it stands for in the original |
|---|---|---|---|
| `siegeJoin` | 1 | 50 | turning up for the siege window at all |
| `siegeKill` | 1 | 2 | one enemy player down inside the siege map |
| `siegeHold` | 1 | 100 | holding a siege objective for a scoring tick |
| `siegeWin` | 1 | 300 | the guild that ends the siege holding Tương Dương |
| `arenaWin` | 2 | 20 | one Hoa Sơn Luận Kiếm round won |
| `arenaLoss` | 2 | 5 | consolation for a round lost |
| `arenaRank` | 2 | 200 | the weekly cross-server ladder payout |

Both paths are on the module surface:

- `award(ws, sale, amount)` — the raw credit. Validates `sale`, requires a positive integer,
  enforces the level-60 hint, then pushes the right balance packet (1210 via `onChange` for
  Thành Chiến, 936 for Luận Kiếm).
- `awardEvent(ws, event, times = 1)` — the named hook a future siege or arena module should call,
  so the sampled numbers live in exactly one place. `module.exports.earn` and
  `module.exports.earnSale` expose the table; the keys, not the numbers, are the contract.

The siege has no captured entry requirement beyond the level-60 hint, and the arena's is a
scheduled cross-server window, so **neither path has a quest gate** and none is added.

## Integration checklist

**Factory deps** (`require('./gameplay/prestige.cjs')({ … })`):

| dep | required | use |
|---|---|---|
| `send` | yes | `send(ws, id, w => …)` from app.cjs |
| `save` | yes | marks the checkpoint dirty after a buy/award |
| `inventory` | yes | `grant(role, id, count)` and `snapshot(ws)` |
| `onChange` | no | called when the **Thành Chiến** balance changes; must resend packet 1210 |
| `arenaPool` | no | `{ get(role), set(role, value) }`; hands the Luận Kiếm pool to the arena module |
| `now` | no | clock injection for the weekly reset (tests) |

**Shared pool with the arena module.** `gameplay/arena.cjs` keeps the Luận Kiếm score in
`role.arena.prestige` and pushes packet 936 from its own `login`. When both modules are wired in,
give this one `arenaPool: { get: r => arena.init(r).prestige, set: (r, v) => { arena.init(r).prestige = v; } }`;
it then reads and spends that number and stops sending 936 itself, so there is exactly one source
of truth and one pusher. Without the dep it owns `role.prestige.arena` and packet 936.

**Wiring in `gameplay.cjs`**: chain `prestige.handle`, call `prestige.login(ws)` on login (it
pushes packet 936 with the Luận Kiếm balance), and pass
`onChange: ws => { sheet(ws); }` — `sheet()` already calls `info()`, which sends 1210.

**`gameplay.cjs` change the coordinator must make** (not touched by this module): in `info()`, the
`i32(0)` between `i32(s.pp)` and `u8(0)` is the Thành Chiến prestige field. It must become
`i32(prestige.siege(r))`.

**Packet ids with fixed body sizes for `validate()`**:

```js
const prestigeSizes = { 2160: 6, 2161: 6 };
```

(`module.exports.packets.sizes` in `prestige.cjs` is the same map.)

**Role fields an admin panel would edit**:

| field | type | meaning |
|---|---|---|
| `role.prestige.siege` | integer ≥ 0 | Danh vọng Thành Chiến |
| `role.prestige.arena` | integer ≥ 0 | Danh vọng Luận Kiếm — **only when `arenaPool` is not wired**; otherwise edit `role.arena.prestige` |
| `role.prestige.week` | `YYYY-MM-DD` | Monday of the week the balances belong to; `prestige.weekKey(Date.now())` produces it, and a mismatch zeroes both pools on the next `init()` |

An admin action that raises a balance should also set `week` to the current `weekKey`, otherwise the
next read wipes it. Pushing the new value to an online client is `prestige.login(ws)` for Luận
Kiếm and a `sheet(ws)` refresh for Thành Chiến.
