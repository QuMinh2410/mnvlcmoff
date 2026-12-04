# Bàn Quay May Mắn / Viên Bàn (lucky spin wheel) — newer build 29ee050459b0, module m-yuanpan

Fresh packet range **3180–3185 (0xc6c–0xc71)** plus the shared generic channel **74275–74277
(0x12223–0x12225)**. ADD-SAFE: the mirrored build `7c1bebf98598` ships no spin-wheel panel, never sends
these, and ignores the S packets — dormant for it. Server module: `server/src/gameplay/yuanpan.cjs`. LOCAL
rules: `server/data/yuanpan.json`. Capture: `resolved-data/client-data-29ee050459b0/ported-modules.json`.

## Where it was read
Store/panel chunk `src/chunk-VHO53SYQ.js`. The spin wheel's enums `w`={Open,Spin,Claim}, `C`={Info,Spin,Claim}
and readers `Q`/`$`/`z` are internal to the chunk; the socket wiring is in the chunk's own init (modes
`M=0` quay, `N=1` lại). The generic `B`/`F` enums (74275–74277) are wired in `main.js`.

## Packets (field-decoded) — spin wheel
C→S
- **Open 0xc6c (3180)** — `i32 (-1 reserved)`.
- **Spin 0xc6e (3182)** — `u8 mode (0=quay, 1=lại/re-spin)`.
- **Claim 0xc70 (3184)** — empty.

S→C
- **Info 0xc6d (3181)** — `i32 (ignored), u8 waiting, i32 o, i32 ma, u8 monCount, monCount*(i32 itemId, u8 own),`
  `i32 tinhId, i32 tinhN, i32 maTId, i32 maTN, u8 maPer, [optional u8 tinhPer]`.
- **Spin 0xc6f (3183)** — `u8 ok, u8 kind, i32 o (landed slot), i32 ma`.
- **Claim 0xc71 (3185)** — `u8 ok, i32 ma`.

## Implemented (spin wheel — main flow)
- **Open → Info** (the 12-slot prize wheel, the per-slot `own` flag, token counts and the spin/re-spin costs).
- **Spin** spends Bàn Quay Tinh Thạch (mode 0) or Bàn Quay Ma Thạch (mode 1, only while a spin is pending),
  rolls a weighted slot and replies Spin(ok, mode, landed-slot, ma) with `waiting=true`.
- **Claim** grants the prize at the landed slot to the bag (via `inventory.grant`), marks it owned and resets.
- **login** pushes only when a spin is pending or the role has won a prize before.

## Left out (deliberate safe no-op) — generic channel 74275–74277
`B`/`F` is a **shared multi-kind state/cfg channel** used by several no-packet sub-views (hoàng đạo, tinh-linh
beast, bàn-quay beast …). Each kind has a different body, so one generic empty reply cannot be emitted safely.
The server **consumes C.Open2 0x12223 (`i32 -1, u8 kind`)** (validated so the socket is not dropped) and stays
dormant — it sends no S.State/S.Cfg. The layouts (`State`: i32 ignored, u8 kind, kind-specific; `Cfg`: u8 kind,
kind-specific) are recorded in the capture file so a future per-kind port can fill them without guessing.

## Local numbers (server/data/yuanpan.json)
The 12-slot prize wheel (itemId + weight) and the spin/re-spin costs are LOCAL balance. The Tinh/Ma Thạch item
ids are local placeholders in the newer-build id range. All marked LOCAL.

## Admin
`actions.cjs` action **yuanpan** `{ clear:true }` / `{ unlockAll:true }` resets the spin state or marks every
prize as won (live).

## Tests
`server/tests/yuanpan.test.cjs` (codec sizes incl. Open2, dormant login, Open round-trip, spin+claim grant,
refusal without currency, the Open2 dormant no-op, persistence) and `server/tests/newbuild-modules.spawn.test.cjs`
(opens Bàn Quay over the wire → S 3181).
