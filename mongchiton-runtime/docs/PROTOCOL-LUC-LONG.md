# Lục Long + Kim Phụng Điêu — newer build 29ee050459b0, module m-luc-long

Fresh packet range **3154–3156 (0xc52–0xc54)**. ADD-SAFE: the mirrored build `7c1bebf98598` ships no Lục
Long panel, never sends C 3154, and ignores S 3155/3156 — dormant for it. Server module:
`server/src/gameplay/luc-long.cjs`. LOCAL rules: `server/data/luc-long.json`. Capture:
`resolved-data/client-data-29ee050459b0/ported-modules.json`.

## Where it was read
Store/panel chunk `src/chunk-RNZ24AE2.js` (enums `P`={State,Cfg}, `j`={Open}; readers `K`/`z`; per-kind
config `G`). The socket wiring is in `main.js` (`asb.send(Open)` with no body; `asb.on(State,K)`,
`asb.on(Cfg,z)`).

## Packets (field-decoded)
C→S
- **Open 0xc52 (3154)** — empty.

S→C
- **State 0xc53 (3155)** — `u8 long, u8 dieu, i32 (ignored), i32 (ignored)`. Whether each dragon kind is active.
- **Cfg 0xc54 (3156)** — `u8 slotCount, slotCount*(i32 pos, u8 slot, i32 ma0, i32 mon10, i32 skill),`
  `u16 monCount, monCount*(i32 monId, u8 star, f64 attack, f64 defence, f64 crit, f64 dodge, f64 hp, i32 voCong),`
  `i32 voCongMax`.

Two kinds, from the client config `G`: **long** (Lục Long: skills 80003160–80003165, mon10 723417…) and
**dieu** (Kim Phụng Điêu: skills 80003174–80003179, mon10 723518…).

## Implemented
- **Open → State + Cfg.** State reflects which dragon kinds the role owns; Cfg lists the per-kind slots
  (built from the captured client config: `pos`, `slot`, `ma0` are local/0, `mon10` and `skill` are captured).
  Dormant default: a role owns neither kind → State `{0,0}` and an empty Cfg, so the panel shows nothing owned.
  **login** pushes only when the role owns a kind.

## Left out (server-authoritative data)
- The **dragon-god beast star-stat table** (`mon` in S.Cfg: attack/defence/crit/dodge/hp/voCong per star) and
  `voCongMax` are server-authoritative balance the client does not carry. They default empty in the LOCAL file,
  so the wire is complete but no balance is invented. Populate `server/data/luc-long.json#mon` to fill them.
- The feature's actual stat application is not folded into combat (additive port, like flying-effects).

## Local numbers (server/data/luc-long.json)
The captured per-kind slot ids (skills/mon10) and the empty `mon`/`voCongMax` placeholders, all marked LOCAL.

## Admin
`actions.cjs` action **luc-long** `{ long, dieu }` toggles ownership of each kind (live).

## Tests
`server/tests/luc-long.test.cjs` — codec size, dormant login, the empty-state round-trip, an owned-kind Cfg
with the captured 6-slot config, and persistence.
