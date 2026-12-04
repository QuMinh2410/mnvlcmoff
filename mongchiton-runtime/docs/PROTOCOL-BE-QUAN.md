# Bế Quan (biguan / 闭关) protocol

Read out of the original client, build `7c1bebf98598`. Bế Quan is a **passive seclusion-cultivation**
feature: the character accrues a cultivation reward (nhân vật kinh nghiệm + chân khí) over real time,
up to a 12-hour ceiling, and the player **claims** it. This build has **no enter/leave packet and no
movement/fight lock** — claiming resets the accumulator and the next session starts immediately. The
panel's own copy: *"Máy chủ luôn tự mở đợt bế quan kế tiếp sau khi nhận thưởng."* Implemented in
`server/src/gameplay/biguan.cjs`.

## Where it lives in the client

- `main.js`: the subsystem is wired alongside Kinh mạch / Đan điền / Cảnh giới / Luyện thể. Its
  outgoing senders are `send.biguan(op)` → opcode `Biguan`, and `request.biguan()` → the shared
  `Open` packet with system byte `Biguan`. The server→client state is bound by
  `alA(socket.on(BiguanState), readerY, store)` and `socket.on(BiguanTip, ...)`; the shared `Result`
  packet routes to the biguan store by its `system` byte (`system === x.Biguan`).
- `chunk-R36NKMCD.js`: the opcode tables.
  - `p` (client→server): `{Open:0x2e4, Meridian:0x2e5, Dantian:0x2e6, Jingjie:0x2e7, Biguan:0x2e8,
    Lianti:0x2e9, Zhenqi:0x2ea}` → **Open = 740, Biguan = 744**.
  - `f` (server→client): `{Config:0x2ee, Zhenqi:0x2ef, MeridianState:0x2f0, MeridianEvent:0x2f1,
    DantianState:0x2f2, JingjieState:0x2f3, BiguanState:0x2f4, LiantiState:0x2f5, Result:0x2f6,
    BiguanTip:0x2f7}` → **BiguanState = 756, Result = 758, BiguanTip = 759**.
  - `x` (Open system bytes): `{Meridian:1, Dantian:2, Jingjie:3, Biguan:4, Lianti:5, Zhenqi:6}` →
    **Biguan system = 4**.
  - the BiguanState reader is `function y(i){return {sec:i32, exp:i32, zhenqi:i32};}`; the shared
    Result reader is `function r(i){return {system:u8, act:u8, status:u8, a:i32, b:i32};}`.
  - status enum `M` = `{Fail:0, OK:1, Refused:2}`; biguan op enum `O` = `{Claim:1, ClaimDouble:2}`.
- `chunk-VBLOGMJZ.js`: the biguan store/panel (`_`). `var m=0x3f7` → the token item **1015
  (Bùa Bế Quan)**; `var R=0x3a98` (15000) is the panel's poll interval (local UI); the cap
  `r = 0xa8c0 = 43200` seconds (12h) is imported from `chunk-R36NKMCD` (`T`). The panel shows
  `hour = floor(sec/3600)`, `minute = floor(sec%3600/60)`, `exp`, `zhenqi`, and prints
  *"Bế quan đã đủ 12 giờ, lợi ích tạm dừng"* once `sec >= 43200`.
- `chunk-3LTENEVM.js`: the Vietnamese labels (`title` "Thiết lập bế quan", `claim` "Phần thưởng x1",
  `claimDouble` "Phần thưởng x2", `buy` "Mua lệnh bài", `tip` "Nhắc nhở: Dùng 1 Bùa Bế Quan lợi ích
  x2", `full`/`note`, `autoLocked` "Máy chủ luôn tự mở đợt bế quan kế tiếp sau khi nhận thưởng").

All integers are big-endian (`network/codec.cjs`).

## Opcodes

| id | dir | body | meaning |
|---|---|---|---|
| 740 | C | `u8 system=4` · `i32 counter` | `Open` — request biguan state (shared with the Mạch family; the server reads only the system byte) |
| 744 | C | `u8 op` | `Biguan` — `op` 1 Claim, 2 ClaimDouble |
| 756 | S | `i32 sec` · `i32 exp` · `i32 zhenqi` | `BiguanState` — accrued seconds (≤ 43200) and the reward that would be claimed |
| 758 | S | `u8 system=4` · `u8 op` · `u8 status` · `i32 exp` · `i32 zhenqi` | `Result` — `exp`/`zhenqi` are the amounts actually granted this claim |
| 759 | S | — | `BiguanTip` — a server push that flashes the panel; **not sent by this server** |

Inbound sizes in `validate()`: 740 → 5 (already set by the Mạch family), 744 → 1 (exported as
`biguan.cjs` `packets.sizes`).

## Server behaviour (`server/src/gameplay/biguan.cjs`)

- `r.biguan = { startAt }`. `sec = min(43200, floor((now - startAt)/1000))`. The field is created
  lazily on the first Open/Claim (a role that never opens the panel keeps no biguan state and the
  server sends nothing — request-driven, like Dịch Cân Kinh / Giáng Long).
- Reward from the accrued seconds: `exp = floor(sec × expPerHour / 3600)`,
  `zhenqi = floor(sec × zhenqiPerHour / 3600)`. **Claim** grants ×1; **ClaimDouble** grants ×2 and
  consumes one Bùa Bế Quan (item 1015) from a bag slot (≥ 100). Both reset `startAt = now`.
- Exp goes through `progression.reward` (handles leveling); chân khí is added to `r.zhenqi.now`
  (capped at `r.zhenqi.max`) and re-pushed with the meridian chân khí packet (751). `onChange`
  re-pushes the sheet, self and inventory.
- Refusals (status 2): nothing accrued yet (the client already greys the button), ClaimDouble with no
  token in the bag (a S112 notice "Trong túi không có Bùa Bế Quan" as well), or an unknown op.

## Local rules (`server/data/biguan-rules.json`)

- `maxSeconds` 43200 — **captured** (client cap, 12h).
- `doubleItem` 1015 (Bùa Bế Quan) and `doubleMultiplier` 2 — **captured** (panel token + "x2" copy).
- `expPerHour` 500, `zhenqiPerHour` 2000 — **LOCAL**: the client carries no accrual rate. Over the
  12h cap this is 6000 exp and 24000 chân khí, a modest amount (zhenqi max is 1,000,000).
- `claimCooldownMs` 0 — **LOCAL**: claiming only resets the accumulator; no extra cooldown.

## Integration

- `gameplay.cjs` builds `biguan` with `{send, save, reward, onChange: refreshAll, onZhenqi:
  ws=>meridian.qi(ws)}`, chains `biguan.handle` after the newer-build modules (its 740/system-4 and
  744 never collide with another handler), and exports it.
- `codec.cjs` spreads `biguan.cjs packets.sizes` ({740:5, 744:1}) into `systemSizes`.
- `app.cjs` has **no** biguan login line: the panel requests its state on open, so a role not using
  biguan sends nothing. (`biguan.login(ws)` exists for admin/refresh and tests.)
- Admin (`src/admin/actions.cjs` `biguan`): `{ reset }` clears the accumulator; `{ full }` fills it to
  12h; `{ seconds }` sets the accrued seconds (by shifting `startAt`). The reward derives from the
  accrued seconds, so this is the single lever.
- Persisted role field: `r.biguan = { startAt }`.
