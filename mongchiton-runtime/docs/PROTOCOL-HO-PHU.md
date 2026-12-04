# Hộ Phù / Bùa protocol (Hộ Thân Phù + Xá Lợi)

Read out of the original client, build `7c1bebf98598`. The `{name:"amulet"}` store in `src/main.js`
drives the "Bùa hộ thân" panel (opened from the Thiên Trúc Tăng NPC — `npc:function` **20** opens the
make/upgrade window, **21** the Thần Long window). Every request rides **one packet id, 1090
(`0x442`)**, with a leading `u8` op. The four reply readers are in `src/chunk-JTNDPBHK.js`
(`n`/`_`/`s`/`c`, exported `a`/`b`/`c`/`d`). Panels: `src/m-xa-loi-XHYEF4UJ.js` (Xá Lợi),
`src/m-tay-luyen-than-long-EYVYVKUX.js` (Thần Long). All integers big-endian; `str` is `u16 len` +
UTF-8. Server module: `server/src/gameplay/amulet.cjs`. Balance table:
`resolved-data/client-data/amulet.json`.

## Client → server — 1090 (`0x442`), `u8 op`

| op | body (after the op byte) | meaning |
|---|---|---|
| **1** QUERY | `i32 itemId` · `i16 slot` | open/refresh the Xá Lợi inlay of an amulet |
| **2** EMBED | `i32 amuletId` · `i16 amuletSlot` · `i32 relicId` · `i16 relicSlot` | khảm a Xá Lợi into the amulet |
| **3** REMOVE | `i32 amuletId` · `i16 amuletSlot` · `u8 relicIndex` | take a Xá Lợi back out |
| **4** PLACE | `u8 kind` · `i32 itemId` · `i16 slot` | put an item in the frame → a cost/rate **preview** |
| **5** PERFORM | `u8 kind` · `i32 itemId` · `i16 slot` · `i16 luckStones` | run the operation |

`kind` (ops 4/5): **1** Hộ Thân Phù thăng cấp, **2** Xá Lợi thăng cấp, **3** Xá Lợi tái tạo võ công
(reset), **4** Thần Long tinh luyện (the grade-8 → legendary refine). `luckStones` is the Đá May Mắn
count, only read for the reset (kind 3). The write sites: `alA` (op 4), `alD` (op 5),
`alE`/`alG` (ops 1/2), the inlay window's remove button (op 3), and the Thần Long window (`alK` op 4
kind 4, `alj.start` op 5 kind 4).

## Server → client

| id | hex | reader | body |
|---|---|---|---|
| **1091** | `0x443` | `n` | `i16 slot` · `u8 max` · `u8 n` · n × (`i32 id`, `i32 skill`, `u8 level`) — the inlay |
| **1092** | `0x444` | `_` | `u8 kind` · `u8 ok` · **then when `ok`**: `i32 id` · `i32 cost` · `i32 need` · `i32 rate` · `i32 next` · `i16 slot` |
| **1093** | `0x445` | `s` | `u8 kind` · `u8 ok` · `i16 slot` — the operation result |
| **1094** | `0x446` | `c` | `u8 kind` · `i32 ms` — the progress bar shown before the result |

- `1092.rate` is a percentage ×100 on the wire (`reader /100`); the panel then shows
  `min(100, rate + luckStones·luckStonePercent)`.
- After a `1093` result the client **re-sends op 4** to refresh the frame, so the server does not need
  to push `1092` itself.

## Balance table (`amulet.json`) vs LOCAL rules

The table carries **only**: `amulets` (grade 1-5, ids 113101-113501), `special` (grade 6-8,
113601-113801), `relics`/Xá Lợi (grade 1-10, 10001-10010), the 35 võ công `skills` a Xá Lợi may
grant, `luckStoneMax` (9), `luckStonePercent` (3), `thanLongAppend` (15) and `thanLongLegendAppend`
(20). It carries **no** cost, success rate, relic capacity or stat number. Those are LOCAL rules in
`server/data/amulet-rules.json`, flagged like the EXP/respawn curves:

- **Advance costs/rates** (`amuletAdvance`, `relicAdvance`): Tụ Linh Châu (9106) + copper per grade,
  a base % plus a luck bar that grows on a miss (like Binh khí). LOCAL.
- **Reset** (`relicReset`): Đá Tinh Luyện (1003) + copper; each Đá May Mắn (1011) adds
  `luckStonePercent` (3 %) up to `luckStoneMax` (9). The % step is captured, the base rate is LOCAL.
- **Capacity** per grade (max 5, the only captured bound — "tối đa là 5 Xá Lợi"). LOCAL split.
- **Stats** (`amulet.add` → `[atk,def,crit,dodge,hp,mp,pp]`): a per-grade curve (LOCAL) + per-relic
  per-level (LOCAL) + the one **captured** figure, the legendary Thần Long line
  `ShenLongFuLianZiPanel#属性加成` (atk/def/crit/dodge +100, hp +200, all võ công +20). It folds into
  the same `systems` vector as Dịch Cân Kinh / Độc Cô in `gameplay.cjs stats()`.

Materials (Tụ Linh Châu 9106, Đá Tinh Luyện 1003, Đá May Mắn 1011) resolve in the catalog via
`original-mall.json`; the amulet (113101-113801) and Xá Lợi (10001-10010) defs come from
`amulet.cjs items` (ids and grades real; the client capture ships no name string, so the name is
built from the grade and the table's own terms "Hộ Thân Phù" / "Xá Lợi Tử" and marked local).

## Modelling notes / what differs on this server

- **One worn amulet.** The original keeps the amulet's state (grade, embedded Xá Lợi) on the item
  instance. This server has no per-instance item storage, so the worn amulet lives on
  `role.amulet = { grade, legend, luck, relics:[{id,skill,level}] }` and advance works in place. You
  acquire one by **using** a Hộ Thân Phù item (`amulet.use`), which equips the higher grade.
- **Xá Lợi per-instance type.** A Xá Lợi carries a võ công type per instance in the original; here
  that one field (`amuletSkill`) is kept locally on the bag instance, assigned at random the first
  time the relic is handled and rerolled by the reset. Flagged as a local extension.
- `role.amulet` fields an admin may edit (action `amulet`): `grade` (0-8), `legend` (bool, needs
  grade 8), `relics` (count of top Xá Lợi to fill). `admin/actions.cjs amuletSummary` reports them.
