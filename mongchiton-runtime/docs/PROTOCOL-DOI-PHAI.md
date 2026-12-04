# Đổi phái (change sect) — newer build 29ee050459b0, module m-doi-phai

Fresh, self-contained packet range **3020–3026 (0xbcc–0xbd2)**. ADD-SAFE: the mirrored build
`7c1bebf98598` ships no Đổi phái panel, never sends these packets, and ignores the S packets, so the
server handler is dormant for it. Server module: `server/src/gameplay/doi-phai.cjs`. LOCAL rules:
`server/data/party-change.json`. Capture: `resolved-data/client-data-29ee050459b0/ported-modules.json`.

## Where it was read
Store/panel chunk `src/chunk-G3EORUUW.js` (newer build). Ids are `var q=0xbcc,k=0xbcd,C=0xbce,E=0xbcf,P=0xbd0,I=0xbd1,T=0xbd2`
and labelled by `Object.assign(r,{[q]:"S.PartyChangeOpen",...})`. The socket wiring lives in the chunk's
own feature init `o({name:"partychange",init(z){...}})`; the readers are `A` (open) and `M` (equip info).
Decoded with `server/scripts/decode-chunk.cjs`.

## Packets (field-decoded)
C→S
- **C.PartyChange 0xbcd (3021)** — `u8 party` (1 byte). Request to change to sect 1..6.
- **C.PartyEquipInfo 0xbcf (3023)** — `i16 slot, i32 id, u8 party` (7 bytes). Quote an equipment-sect conversion.
- **C.PartyEquipChange 0xbd1 (3025)** — `i16 slot, i32 id, u8 party` (7 bytes). Perform it.

S→C
- **S.PartyChangeOpen 0xbcc (3020)** — `u8 current, u8 count, count*(u8 party, u8 open)`. The sect menu.
- **S.PartyChangeResult 0xbce (3022)** — `u8 ok, u8 party`. Client sets current + closes the panel when `ok=1`.
- **S.PartyEquipInfo 0xbd0 (3024)** — `i16 slot, i32 id, u8 party, i32 next, i32 material, i32 count, u32 copper, u16 rate`. `rate` is per-10000; the client shows a conversion only when `next!=0`.
- **S.PartyEquipResult 0xbd2 (3026)** — `u8 ok`.

The six parties, from the client: 1 Thiếu Lâm, 2 Toàn Chân, 3 Cổ Mộ, 4 Đào Hoa, 5 Bạch Đà, 6 Minh Giáo.
There is no C "open" packet — the client opens the change menu on receiving S.PartyChangeOpen (pushed when
the player talks to the Đổi phái NPC, client func 62 opens the *equip* sub-panel).

## Implemented
- **Sect change (main flow).** `handle` consumes C.PartyChange, validates the target (must exist, be open,
  differ from the current sect) and that the role holds one **Bùa Đổi Môn Phái** (LOCAL item id), spends it,
  sets `role.party`, converts the learned party-skills and replies S.PartyChangeResult. Skills convert for
  free with level unchanged, exactly as the panel text promises.
- **Skill conversion (LOCAL rule).** Each learned party-skill is remapped to the target party's skill in the
  same `(needLevel, mode)` slot, keeping its level and hotbar slot; party-0 (shared) skills are untouched.
  The server skill catalog (`server/data/skills.json`) only carries parties 1–4, so sects 5/6 are marked
  `open:false` in the LOCAL rules (no skill set to convert into); re-open them in the data file if a party-5/6
  skill set is added.
- **`open(ws)`** pushes S.PartyChangeOpen (the party menu). Exposed for the NPC hook and the admin `sect` edit;
  **login stays dormant** (the menu must not pop open on every login).

## Left out (deliberate safe no-op)
- **Equipment-sect conversion** (C.PartyEquipInfo/Change). Converting a worn equipment to another sect needs
  the newer build's cross-party equipment-id table, which the client does not carry (server-authoritative).
  The wire is handled but the quote replies `next=0` ("no conversion available") and the change replies
  `ok=0` with a Vietnamese notice. No wire format is guessed; add the id table to enable it later.

## Local numbers (server/data/party-change.json)
Party open-flags, the Bùa Đổi Môn Phái item id (`token`, local placeholder in the newer-build id range), and
the equipment-conversion cost/rate (`equip.material 40826`, `copper`, `rate`). All marked LOCAL in the file.

## Admin
`actions.cjs` action **sect** `{ party }` sets `role.party` (live; refresh re-pushes the skill sheet).

## Tests
`server/tests/doi-phai.test.cjs` — codec sizes, dormant login, the party menu, a full sect change with skill
remap + token spend + persistence, refusals (no token / same sect / closed sect), and the equip-quote no-op.
