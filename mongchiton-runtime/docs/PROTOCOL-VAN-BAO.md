# Vạn Bảo Các (gem-appraisal betting) — newer build 29ee050459b0, module m-van-bao

Fresh packet range **3070–3073 (0xbfe–0xc01)**. ADD-SAFE: the mirrored build `7c1bebf98598` ships no Vạn Bảo
Các panel, never sends these, and ignores the S packets — dormant for it. Server module:
`server/src/gameplay/van-bao.cjs`. LOCAL rules: `server/data/van-bao.json`. Capture:
`resolved-data/client-data-29ee050459b0/ported-modules.json`.

## Correction to the build delta
`docs/BUILD-29ee050459b0.md` / `build-delta-29ee050459b0.json` listed m-van-bao as `0xc4f/0xc51 → 0xc50`
(3151–3153), flagged "strong-but-circumstantial". That attribution is **wrong**: 0xc4f/0xc50/0xc51 belong to
**m-tinh-linh** (verified in `main.js`: `var iY={State:0xc50}, cL={Open:0xc4f,Pick:0xc51}; anV({name:"tinhlinh",...})`).
The real Vạn Bảo Các packets are **0xbfe–0xc01**, read from the `vanbaocac` feature init in `main.js`
(`addStyle("css/vanbaocac.css")`, readers `Vtt`/`ztt`). The panel strings are in `src/chunk-PZPPDXP5.js`.

## Packets (field-decoded)
C→S
- **Op 0xbfe (3070)** — op-dispatched: `u8(1)` = info request; `u8(2), u8 count, count*(u8 group, u8 cell, i32 lệnh)` = submit picks (≤32 picks).

S→C
- **Info 0xbff (3071)** — `i32 left(ms, -1=chờ), i32 price, i32 token(held), u8 groupCount,`
  `groupCount*(u16 mult*10, u8 cellCount, cellCount*(u8 gemCount, gemCount*i32 gemId, i32 mine))`.
- **SubmitAck 0xc00 (3072)** — `u8 ok`.
- **Reveal 0xc01 (3073)** — `i32 gem, u32 mob`.

## Implemented (main flow)
- **Op op1 → Info** (the reward groups, the Giám Bảo Lệnh price and held count, and each cell's `mine` = the
  lệnh the player placed, plus the round's remaining time).
- **Op op2 → submit**: validates each pick, spends one Giám Bảo Lệnh per lệnh, opens/extends a per-role round,
  and replies SubmitAck.
- **Round reveal** (per-role timer, checked on `tick` and lazily on info): when `roundMs` elapses the server
  draws a gem, sends Reveal, and for any pick on a cell covering that gem locks a TPoint reward
  `price × lệnh × mult` (packet 850 refreshes the wallet). The round then resets.
- **login** pushes only when the role has an open round.

## Local numbers (server/data/van-bao.json)
The reward groups (cells → gem ids, per-group multiplier), the Giám Bảo Lệnh price and round duration, and the
token id are LOCAL balance the client does not carry (gem ids and the token id are local placeholders).

## Admin
`actions.cjs` action **van-bao** `{ clear:true }` cancels an open giám-bảo round (live).

## Tests
`server/tests/van-bao.test.cjs` — dormant login, the info round-trip (groups/price/token/left), a pick submit
that spends lệnh and opens a round, refusal without lệnh, the timed reveal, and a winning reveal locking
`price × lệnh × mult` TPoint.
