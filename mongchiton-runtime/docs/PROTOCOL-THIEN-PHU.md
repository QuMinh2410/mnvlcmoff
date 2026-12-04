# Thiên Phú (talents) — newer build 29ee050459b0, module m-thien-phu

Fresh packet range **58251–58328 (0xe38b–0xe3d8)**, above the core max 40301. ADD-SAFE: the mirrored build
`7c1bebf98598` ships no Thiên Phú panel, never sends these, and ignores the S packets — dormant for it.
Server module: `server/src/gameplay/thien-phu.cjs`. LOCAL rules: `server/data/thien-phu.json`. Capture:
`resolved-data/client-data-29ee050459b0/ported-modules.json`.

## Where it was read
Store/panel chunk `src/chunk-ETJ6J24R.js` (enums `J`/`Z`; readers `st` Info, `ot` Inlay; helpers `N`/`q` for
talent ids). The C writers and the S handler registrations are in `main.js` (decoded against its string table).

## Packets (field-decoded)
C→S (all empty unless noted)
- **View 0xe38b (58251)**, **Refresh 0xe38d (58253)**, **Guess 0xe38f (58255)**, **Claim 0xe393 (58259)**, **InlayView 0xe3bd (58301)** — empty.
- **Forget 0xe3bf (58303)** — `u8 slot`.
- **Wake 0xe3c1 (58305)** — `u8 slot, u8 flag`.
- **Inlay 0xe3c3 (58307)** — op-dispatched: op0 `u8(0), i32 id, i16 slot, u8 flag`; op1 `u8(1), u8 from, u8 to`.
- **Fuse 0xe3d5 (58325)** — `u8 count, count*i32 id`.

S→C
- **Info 0xe38c (58252)** — `u8 flags, i32 doanFree, i32 nghichLan, i32 moiFree, i32 moiGia, i32 cho, u8 choO,`
  `u8 vongCount, vongCount*(i32 id, u8 hot), i64 hp, i64 mp, i64 pp, i64 atk, i64 crit, i64 def, i64 dodge,`
  `i32 pctMp, i32 pctPp, i32 strong, i64 tang`. (`flags & 0x1` enables the khảm-nạm sub-panel.)
- **Guess 0xe390 (58256)** — `u8 result, i32 (ignored)`.
- **Inlay 0xe3be (58302)** — `i32 hoanTinh, i32 soHoanTinh, u8 oCount, oCount*(u8 he, i32 id, u8 state,`
  `i64 gia, u32 han, i32 dong, i32 khi, i32 tang)`.
- **Fuse 0xe3d8 (58328)** — `u8 ok, i32 (ignored)`.

The `i64` fields are 64-bit big-endian (written via `Buffer.writeBigInt64BE`, through the codec `Writer.num`).

Talent ids: permanent base **9811**, temporary base **9881**; 7 hệ (order `[1,2,5,3,4,7,6]`) × 10 loại.
`id = base + heIndex*10 + (loai-1)`.

**S.Claim 0xe394 (58260) and S.Result 0xe3c0 (58304) are declared in the client enum but have no `on()`
handler**, so the server never emits them — after each action it re-pushes Info (and Inlay) instead.

## Implemented
- **View → Info** and **InlayView → Inlay** with the full wire; dormant default (flags=inlay-enabled, empty
  talent list, zero i64 stats) for a role that owns nothing.
- **Đoán mệnh**: Refresh cycles the hệ being guessed, Guess rolls a wheel segment and sets a pending talent,
  Claim grants it (and it then appears in Info's `vong` with its stat contribution).
- **Khảm nạm**: Inlay op0 inlays an owned talent into a slot; op1 moves two slots; Forget removes; Wake toggles.
- **Fuse**: `fuse.need` same-hệ owned talents → one talent of the next loại; replies S.Fuse(ok).
- **login** pushes only when the role owns talents or has inlays.

## Local / display-only numbers (server/data/thien-phu.json)
The fortune odds and free-draw counts, the per-talent stat magnitudes (shown as the i64 totals) and the fuse
recipe are LOCAL balance the client does not carry. The stat totals are **display-only** (not folded into
combat stats), matching the additive flying-effects precedent.

## Admin
`actions.cjs` action **thien-phu** `{ grant:<id> }` / `{ free:<n> }` / `{ clear:true }` grants a talent, sets
free đoán-mệnh draws, or clears the state (live).

## Tests
`server/tests/thien-phu.test.cjs` — codec sizes, dormant login, the empty Info with zero i64 stats, the
đoán-mệnh Guess+Claim flow (stats scale with owned talents), InlayView/Inlay op0+op1, Fuse, the
non-emission of 58260/58304, and persistence.
