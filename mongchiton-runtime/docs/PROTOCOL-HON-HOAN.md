# Hồn Hoàn (soul-ring) — newer build 29ee050459b0, module m-hon-hoan

Fresh packet range **3160–3166 (0xc58–0xc5e)**. ADD-SAFE: the mirrored build `7c1bebf98598` ships no
Hồn Hoàn panel, never sends these, and ignores S 3161 — dormant for it. Server module:
`server/src/gameplay/hon-hoan.cjs`. LOCAL rules: `server/data/hon-hoan.json`. Capture:
`resolved-data/client-data-29ee050459b0/ported-modules.json`.

## Where it was read
Store/panel chunk `src/chunk-V25OWYHH.js` (ids `J` enum, reader `nt`). The C writers are in `main.js`
(`asf.up/brk/pick/move/takeOff/unlock`, decoded against the main.js string table: `send`, `i32`, `i16`,
`Up/Break/Pick/Move/Unlock`). The socketed-item sub-record uses the shared item-instance reader
`chunk-NYNBJRZB.js#c`, which is byte-identical to the server's `inventory.writeItem`.

## Packets (field-decoded)
C→S
- **Open 0xc58 (3160)** — empty.
- **Up 0xc5a (3162)** — empty. Nâng cấp +1 (spends Hồn Nguyên Đơn).
- **Break 0xc5b (3163)** — `u8 guard`. Đột phá a ×10 gate (spends Đột Phá Hồn Lực; optional Linh Phách Hộ Thể guard).
- **Pick 0xc5c (3164)** — `i32 skill, u8 flag`. Choose a Hồn Vực skill.
- **Move 0xc5d (3165)** — `i16 pos, u8 kind (9=khảm/socket, 2=tháo/unsocket), i16 target`.
- **Unlock 0xc5e (3166)** — `i16 pos`. Unlock Hồn Cốt cell 5/6.

S→C
- **State 0xc59 (3161)** — `i32 who, u8 open, i32 lv, i32 needUp, i32 skillLv, i32 needBreak, i32 needGuard,`
  `f64 bao, f64 ne, f64 wg, f64 wf, u8 slotCount, slotCount*(i16 pos, u8 open, i32 unlock, i32 tier,`
  `u8 hasInst, [item-instance if hasInst]), i32 pick`.

## Implemented
- **Level, breakthrough, skills, cell-unlock (main flow).** Up raises the level spending Hồn Nguyên Đơn; at
  each ×10 a Break is required (success advances; failure without a guard drops 1–9 levels, never below the
  last broken milestone; a guard prevents the drop). Pick selects a Hồn Vực skill (unlocked at 10/40/70/100).
  Unlock opens Hồn Cốt cells 5/6 with Hồn Cốt Khải Giới; cells 1–4 open automatically at levels 30/60/90/100.
- **State** reports level, the next-step material need, skill level, the four display stats, the six cells and
  the picked skill. The four `f64` stats are **display-only** — like flying-effects, the server tracks the
  state and answers the panel but does not fold these into combat stats (keeps the port additive).

## Left out (deliberate safe no-op)
- **Socketing huân chương into a Hồn Cốt cell** (Move). The resist pipeline and the huân chương catalog are
  server-authoritative and not carried by the client. The wire is handled (Move re-pushes State) but cells
  stay empty (`hasInst=0`), so the socketed item-instance sub-record is never emitted. The sub-record format
  is known (it is `inventory.writeItem`, build-identical) and recorded in the capture file, so it can be
  wired later without guessing.

## Local numbers (server/data/hon-hoan.json)
Max level, break interval, per-op material counts, breakthrough rate (per-10000), the four display-stat
coefficients, the cell-unlock tiers, and the five material ids. 741513 (upgrade) and 741514 (break) are
confirmed from the client; the guard/unsocket/cell-unlock ids are best-effort and marked LOCAL.

## Admin
`actions.cjs` action **hon-hoan** `{ lv }` / `{ clear:true }` sets the level (broken milestones follow) or
clears the progress (live).

## Tests
`server/tests/hon-hoan.test.cjs` — codec sizes, dormant login, the State round-trip, Up + the ×10 gate,
guarded Break, cell Unlock, skill Pick + the socket no-op, and persistence.
