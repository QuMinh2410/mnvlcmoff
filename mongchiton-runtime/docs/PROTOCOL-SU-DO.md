# Sư đồ protocol (mentor / apprentice)

Read out of the original client, build `7c1bebf98598`. The whole system rides on **two** packet
ids and an op byte:

| direction | packet id | shape |
|---|---|---|
| C → S | **878** (`0x36e`, `pt`) | `u8 op` + body |
| S → C | **879** (`0x36f`, `dt`) | `u8 op` + body |

The op enums, the inbound readers and the prestige-shop panel are all in
`src/chunk-QKOR3L2W.js` (`v` = client ops, `lt` = server ops, readers `St`/`vt`/`wt`/`yt`/`Ot`/`Ct`).
The store that wraps them — `send: (op, fn) => socket.send(878, w => { w.u8(op); fn(w); })` and the
`socket.on(879, …)` switch — is the `{name:"mentor"}` plugin inside `src/main.js`, together with the
whole UI (`UG` finder, `qG` roster tab, `GG` rewards, `FG` recommendations). `src/m-su-do-4X3AKBOA.js`
is only an alternative skin and calls the same store.

Recover both with `node server/scripts/decode-chunk.cjs <chunk.js> 12000`; see
`docs/CLIENT-CHUNKS.md` for the method. All integers are big-endian and `str` is
`u16 length` + UTF-8, like the rest of the protocol (`network/codec.cjs`).

Balance/text data is `resolved-data/client-data/mentor.json`: `maxSlot` (3), `anSu.id` (2007,
"Lệnh Ân Sư"), `shop` (5 rows, each `{id, type:3, item, price, name, icon, iconBig, desc, useDesc}`)
and `text` (the Vietnamese panel strings).

## Client → server, packet 878

| op | name | body after op | meaning |
|---|---|---|---|
| 1 | `List` | — | request my sư môn roster (sent on panel open and every 5 s while open) |
| 2 | `Candidates` | `u8 mode` · `i32 page` · `u8 perPage` | browse candidates; `mode 0` = masters to bái sư, `mode 1` = disciples to thu đồ. The client always asks for `perPage = 10` (`bt`) |
| 3 | `Request` | `u8 mode` · `i32 roleId` | ask; `mode 0` = "be my sư phụ", `mode 1` = "be my đồ đệ" |
| 4 | `Answer` | `u8 kind` · `i32 fromId` · `u8 accept` | answer an `Ask`; `kind` echoes the one received |
| 5 | `Leave` | — | rời sư môn (disciple only) |
| 6 | `Kick` | `i32 roleId` | trục xuất a disciple (master only) |
| 7 | `AutoConfirm` | `u8 on` | toggle auto-accept |
| 8 | `MasterClaim` | `i32 discipleId` | claim one disciple's row in the rewards panel |
| 9 | `RewardList` | `u8 page` | the rewards panel's page (clamped client-side by `G` in `chunk-TQLU2S5M.js`) |
| 10 | `ClaimExp` | — | claim my accumulated exp |
| 11 | `ClaimPrestige` | — | claim my accumulated sư đồ prestige |
| 12 | `CraftMedicine` | — | master: phát Cường Thân Dược (daily) |
| 13 | `TakeMedicine` | — | disciple: nhận Cường Thân Dược (daily) |
| 14 | `UseAnSu` | — | use one Lệnh Ân Sư (`mentor.json#anSu.id` = 2007) |
| 15 | `SetTitle` | `i32 discipleId` · `str title` | set a disciple's danh hiệu; the input is capped at 8 display chars (`ot`/`gt`) |
| 16 | `Info` | `i32 roleId` | inspect a candidate (throttled to one every `Rst` ms client-side) |
| 17 | `ShopList` | `u8 3` | list the prestige shop; the `3` is `K` and matches `mentor.json#shop[].type` |
| 18 | `ShopBuy` | `i32 shopRowId` · `u16 count` | buy; the input accepts 1…999 (`M`) |

## Server → client, packet 879

| op | name | body after op |
|---|---|---|
| 1 | `Members` (`St`) | `u8 type` · `u8 n` · n × (`i32 id`, `u8 master`, `str name`, `u16 level`, `str title`, `u8 online`) |
| 2 | `Candidates` (`vt`) | `u8 type` · `i32 pages` · `i32 page` · `u8 n` · n × (`i32 id`, `str name`, `u16 level`, `u16 have`, `u16 slot`, `u8 party`) · `f64 claimableExp` · `i32 claimablePrestige` |
| 3 | `Ask` | `u8 kind` · `i32 fromId` · `str fromName` |
| 5 | `Recommend` (`yt`) | `u8 kind` · `u8 n` · n × (`i32 id`, `u8 head`, `str name`, `u16 level`, `u8 party`) · then **only when `kind === 1`**: `u8 have` · `u8 max` |
| 8 | `Claimed` | `u8 ok` |
| 9 | `Rewards` (`wt`) | `u8 pages` · `u8 page` · `u8 n` · n × (`i32 id`, `str name`, `u16 level`, `f64 exp`, `f64 prestige`) |
| 14 | `AnSuTip` | — (pops the "dùng Lệnh Ân Sư" lead) |
| 15 | `Self` | `i32 prestige` · `u8 flags` |
| 16 | `Info` (`Ot`) | `i32 roleId` · `i32 body` · look: `u8 n` + n × (`u8 kind`, `i32 avatar`) · `f64 power` · `f64 kungfu` · items: `u8 n` + n × *item* · sets: `u8 n` + n × `u8` · optionally `str husband` · `str wife` · `f64 marriedAt` |
| 17 | `Shop` (`Ct`) | `u8 goodsKind` · `u8 n` · n × (`i32 rowId`, `i32 itemId`, `i32 price`) |
| 18 | `Bought` | — (re-requests `ShopList`) |

- `Self.flags`: bit `1` (`ft`) = auto-accept is on, bit `2` (`ht`) = the Lệnh Ân Sư has been used.
- **`type` / `kind` semantics.** `Members.type === 0` is the disciple view (`isDisciple()` in
  `main.js`): the rows are the sư phụ — the one with `master = 1` — plus the fellow disciples, and
  only this view shows "Rời sư môn". `type === 1` is the master view: the rows are my disciples and
  SetTitle / Kick / CraftMedicine light up. `Candidates.type` echoes the requested `mode`.
  `Ask.kind` is the mirror of the asker's `Request.mode`: `kind 0` = "X muốn nhận bạn làm đồ đệ"
  (from `mode 1`), `kind 1` = "X muốn bái bạn làm sư phụ" (from `mode 0`).
  `Recommend.kind 0` = suggested masters, `kind 1` = suggested disciples (and carries have/max).
- The *item* layout in `Info` is the shared one (`I` in `src/chunk-LTSCT4IL.js`), byte-for-byte what
  `inventory.writeItem` already writes. The optional trailing block is `dt` in the same chunk: the
  couple inscription of the jade in slot 16, read only when bytes remain.
- Level gate: `Ust = 15`. Below level 15 the social tab refuses to open with
  `text["#等级不到15级"]` ("Không đủ cấp 15").

## Local balance (not in the captured data)

- **Reward amounts.** The panel text says rewards land "mỗi 5 cấp" of the disciple, and the wire
  carries exp as `f64` and prestige as `i32`, but no original table exists. `mentor.cjs` accrues
  `200 × level` exp and `5` prestige per 5-level step, to both sides, lazily on login/tick.
- **Cường Thân Dược.** `mentor.json` carries no item or buff id for it, so ops 12/13 only mark the
  day and credit the master `+10` prestige; no item or temporary buff is granted. Recovering the
  buff id is the remaining gap in this system.
- **`Info.power` / `Info.kungfu`.** This server has no original combat-power table, so `power` is
  `atk×2 + def×2 + hp/10` from `stats()`; `kungfu` is `appearance.realm()`, the captured LOOK_REALM
  ladder.
- **Ask lifetime** 60 s; **graduation (xuất sư)** is mentioned in the panel text but has no op or
  field in the protocol, so it is not modelled.
- `UseAnSu` grants `drugValue` of item 2007 from the original catalog (50,000,000 exp) — that part
  *is* captured data.

## Integration checklist

**Factory deps** (`server/src/gameplay/gameplay.cjs`, next to `guild` and `social`):

```js
const mentor = require("./mentor.cjs")({
  send, clients, roles, save, stats,
  writeItem: inventory.writeItem,
  grant: (r, id, count) => inventory.grant(r, id, count),
  changed: ws => { self(ws); sheet(ws); inventory.snapshot(ws); },
});
```

Then chain `if (mentor.handle(ws, id, b)) return true;` in `handle`, call `mentor.login(ws)` from
the login path, `mentor.tick(ws)` from the 50 ms tick (it self-throttles to 2 s) and
`mentor.logout(ws)` on disconnect. `changed` must re-send the skill/attribute state because the
module hands out exp: `gameplay.self(ws)` already does that via `state(ws)` (packets 211/1212).

**`validate()` in `network/codec.cjs`.** Packet **878** is variable-length (op 15 `SetTitle` carries
a string), so it gets no fixed entry; the module's reader throws `mentor length` on any mismatch and
the socket closes. If you prefer a cheap pre-check, the only safe one is `id === 878 && b.length < 1`.
Per-op body sizes (op byte included), for reference: op 1/5/10/11/12/13/14 → 1; op 7/9/17 → 2;
op 6/8/16 → 5; op 3 → 6; op 2/4/18 → 7; op 15 → 7 + title bytes.

**Role fields an admin panel would edit** — all under `role.mentor`:

| field | type | meaning |
|---|---|---|
| `master` | role id | my sư phụ, `0` when none |
| `disciples` | `[{ id, title, exp, prestige }]` | my đồ đệ (max `mentor.json#maxSlot` = 3) and their unclaimed rewards |
| `prestige` | int | sư đồ prestige balance (the shop currency) |
| `pending` | `{ exp, prestige }` | my own unclaimed rewards |
| `auto` | bool | auto-accept asks |
| `usedAnSu` | bool | the Lệnh Ân Sư flag in `Self` |
| `medicineDay` | `YYYY-MM-DD` | daily Cường Thân Dược lock (UTC+7, same boundary as the mall) |
| `level` | int | the level the last reward step was paid at |

Both sides of a relationship must stay consistent: an edit that clears `master` has to drop the
matching row from the other role's `disciples`, and vice versa.

**Known catalog conflict.** `mentor.json#shop` sells items 2001…2005 ("Sơ Tu Đơn" … "Tôn Tu Đơn"),
but `inventory.cjs`'s local starter gear squats on 2001/2002/2003 and 2004/2005 are absent from the
catalog altogether. `ShopBuy` therefore grants the wrong (or no) item until those five original
definitions are added. The module passes the captured `shop[].item` through untouched.
