# Rèn trang bị protocol (equipment upgrades: cường hóa, khảm ngọc, tẩy luyện, thiên sinh, thăng cấp)

Read out of the original client, build `7c1bebf98598`. These systems all ride **one** packet family —
the equip family that `chunk-XO7GRDPU.js` defines — the same one the Đồ Đằng engrave (op 14) already
uses (`docs/PROTOCOL-DO-DANG.md`, `server/src/gameplay/tuteng.cjs`). `server/src/gameplay/equip-upgrade.cjs`
implements the rest of that family; `tuteng.cjs` keeps op 14. All integers are big-endian
(`network/codec.cjs`).

## Where each piece lives (all in build `7c1bebf98598`)

| piece | chunk | notes |
|---|---|---|
| packet ids `e`, op numbers `r`, material ids `x` | `chunk-XO7GRDPU.js` | integer const objects (decode confirms them byte-for-byte against `docs/PROTOCOL-DO-DANG.md`) |
| wire bodies (the store send/read methods) | `main.js` | the equip store class |
| item instance reader `I` (stars/opts/gems/…) | `chunk-LTSCT4IL.js` | see below |
| Cường hóa / Tẩy luyện / Thiên sinh / Thăng cấp panel | `m-cuong-hoa-IWGSUUYO.js` | tabs `EquipStrengthenCanvas`, `EquipAttributeResetPanel`, `EquipInnateAttributeStrengCanvas`, `升阶` |
| Khảm ngọc panel | `m-da-quy-NUSCC4GW.js` | `store.gemRemove(slot, itemId, socket)`; inlay delegates `inlay(gem)` to the equip store |
| Repair / Synth / Thần Binh panels | `m-sua-do`, `m-hop-vat-pham`, `m-than-binh` / `chunk-WPLZL73I` | out of scope here (see §Skipped) |

`decode-chunk.cjs <chunk> [count]` recovers each panel's string table (`docs/CLIENT-CHUNKS.md`). The
panels confirm the mirrored client really sends this family; the newer build's separate **m-forge**
(C `0xc26/0xc27`, S `0xc2b–0xc2d`) is a *different* system and is explicitly not ported
(`docs/BUILD-29ee050459b0.md §8`).

## The equip packet family (chunk-XO7GRDPU)

Packet ids `e` (C→S / S→C):

```
C: Info 700, Strengthen 701, Restar 702, Reroll 703, Innate 704, Rows 705, Values 706,
   Engrave 707, Agree 708, GemMerge 709, GemInlay 710, GemRemove 711, GemAdvance 712,
   Synth 713, RepairInfo 714, Repair 715, AscendInfo 716, Ascend 717, OrangeMake 1360, OrangeReset 1361
S: Info 720, Bar 721, Result 722, Confirm 723, GemMerge 724, RepairInfo 725, RepairDone 726,
   AscendInfo 727, AscendResult 728, Panel 1370, AscendTip 1371
```

op numbers `r` (the `u8 op` carried by Info/Agree):

```
Strengthen 1, Restar 2, Reroll 3, Synth 5, GemMerge 8, GemInlay 11, Rows 12, Values 13,
Engrave 14, Innate 15, GemMergeAll 16, GemAdvance 18, OrangeMake 27, OrangeReset 28
```

material item ids `x`:

```
Diamond 1001, Wash 1002, Refine 1003, Upgrade 1004, StarCharm 1005, SoulCharm 1006,
Lucky 1011, Innate 1021, Totem 9108, Mystic 9109, Jade 9119, AncientIron 9354, DivineIron 9356,
OrangeMake 9168, OrangeReset 9169
```

Bodies (from the store class in `main.js`; every member is a fixed size `codec.validate()` enforces):

- **C 700 Info**: `u8 op · i16 slot · i32 extra` (7 bytes)
- **C 701/703/704/710/711/717** (and every other *start*): `i16 slot · i32 material · u8 extra` (7 bytes)
- **C 708 Agree**: `u8 op · i16 slot · u8 yes` (4 bytes)
- **S 720 Info**: `u8 op · i16 slot · i32 itemId · i32 rate · i32 cost · i32 material · i32 count · i32 reward · i32 extra`
- **S 721 Bar**: `u8 op · i32 ms`
- **S 722 Result**: `u8 op · u8 ok · i16 slot`
- **S 723 Confirm**: `u8 op · i16 slot · old · fresh`, where each list is `u8 n · n × (u8 type · i32 val · i32 max)`

For gems the panel passes a socket in the `u8 extra` byte: `m-da-quy` calls
`store.gemRemove(slot, itemId, socketIndex)` over a loop of six socket cells, and the inlay callback
hands the equip store the chosen gem. So **C710 GemInlay** = `i16 slot · i32 gemItemId · u8 socket`
and **C711 GemRemove** = `i16 slot · i32 equipItemId · u8 socket`.

`codec.cjs` already lists 700/707/708 (Đồ Đằng). This change adds 701/703/704/710/711/717 (all 7
bytes) as `equipUpgradeSizes` (`equip-upgrade.cjs` `module.exports.packets.sizes`).

## Item instance record — the `I` reader (chunk-LTSCT4IL)

Decoded field-for-field from `function I(am){…}`:

```
i16 slot
i32 id
i32 count
u8  quality
u8  flags            (bit 0x01 = bind; bit 0x80 = "gem slots full")
i32 dur
u8  innate
u8  nStars ; nStars × u8
u8  nOpts  ; nOpts  × (u8 type, i32 val)
i32 durMax
u8  nGems  ; nGems  × (i32 id, u8 type, i32 val)
u8  cvFlags          (cvType = cvFlags & 0x3f ; 0x80 chiến hồn, 0x40 gem lock)
u8  cvVal
u8  ascend
[flags & 0x02] amulet block (i32 skill · u8 level · u8 n · n×(…))   -- a separate system
```

`opts`/`gems` carry a 1-byte attribute `type`; types **1-7** are atk, def, crit, dodge, hp, mp, pp
(the same seven the sheet shows). `inventory.cjs` previously wrote the three count bytes as `0`
(so stars/opts/gems never reached the client). It now emits the variable-length blocks through the
shared helper `writeInstanceTail(w, it)`, used by `snapshot` (S241 bag), `body` (S241 worn) and
`writeItem` (trade/mail/stall/ranking). For an item with no upgrades the bytes are **identical** to
the old fixed tail, so nothing else on the wire changes. The amulet block (`flags & 0x02`) is left to
its own system.

## What is implemented here vs skipped

| system | op / packets | status | stored on the instance |
|---|---|---|---|
| **Cường hóa** (strengthen) | op 1, C701 | **implemented** | `stars` (array; its length = enhancement level) |
| **Tẩy luyện** (reroll opts) | op 3, C703 + Agree C708 | **implemented** | `opts` (array of `{type,val}`) |
| **Khảm ngọc** (gem inlay/remove) | C710 / C711 | **implemented** | `gems` (array of `{id,type,val}`) |
| **Thiên sinh** (innate) | op 15, C704 | **implemented** | `innate` (byte) |
| **Thăng cấp** (ascend) | op 17, C717 | **implemented** | `ascend` (byte) |
| Restar (thăng sao) | op 2, C702 | skipped | the mirror panel's star display is the same `stars` field; no distinct flow was needed, so C702 is left for a future module |
| Synth / GemMerge / GemAdvance | op 5/8/18, C709/712/713 | skipped | no local reward/stat tables were captured |
| Repair | C714/715 | skipped | durability is already a no-op here (every instance ships `dur 0`, `durMax 0`) |
| Thần Binh (Hổ Dực 虎翼) wash | own packets 0x730-0x733 / 0x73a-0x73d (`m-than-binh`) | skipped | a separate packet family, not this one |
| Thần Long Hộ Thân Phù reroll (`m-tay-luyen-than-long`) | — | skipped | that panel rerolls an amulet (护身符), part of the amulet system |

All five implemented ops are driven by panels the **mirrored** client ships (`m-cuong-hoa`, `m-da-quy`),
so none of this is dormant-for-the-mirror code.

## Flows `equip-upgrade.cjs` implements

1. **C700 Info** `u8 op · i16 slot · i32 extra` → **S720** with the op's `rate`, copper `cost`,
   `material`, `count`, `reward 0` and `extra` = the item's current level. Ops 1/3/15/17 and the gem
   op 11 are answered; op 14 belongs to `tuteng.cjs` (which runs first), every other op falls through.
2. **C701 Strengthen** `i16 slot · i32 material · u8 extra(lucky crystals)` → charge copper + Đá Thăng
   Cấp (1004), optionally spend Đá May Mắn (1011) to raise the rate, roll, then:
   - success → `stars` length +1, **S722** `ok 1`;
   - failure below `safeLevel` → level unchanged; at/above `safeLevel` → level −1 unless a Hồn Phù
     (1006) is held (then it is consumed to hold the level), **S722** `ok 0`;
   - re-send the item records + S720 so the panel refreshes.
3. **C703 Reroll** `i16 slot · i32 material · u8 extra` → charge copper + Đá Tinh Luyện (1003), roll a
   fresh `opts` set, **S723 Confirm** (old vs new). **C708 Agree** `u8 3 · i16 slot · u8 yes`: yes writes
   the new `opts`, no keeps the old (materials spent either way, exactly like Đồ Đằng engrave), then
   **S722** + S720.
4. **C704 Innate** / **C717 Ascend**: like strengthen but raise the `innate` / `ascend` byte; a failure
   keeps the level (no drop).
5. **C710 GemInlay** `i16 slot · i32 gemId · u8 socket` → consume one gem from the bag, append
   `{id,type,val}` to `gems` (next free socket), **S722** `ok 1` (free, 100%, per the captured panel
   text "Khảm/ Tách đá quý không mất đồng và Chân khí"). **C711 GemRemove** `i16 slot · i32 equipId ·
   u8 socket` → drop that socket, return the gem to the bag.

The stat bonuses reach combat through `equip-upgrade.cjs bonuses(role)`, which `gameplay.cjs stats()`
folds into the gear/passive sums the sheet (S380) and self-attr (S113) report, so the enhancement,
gems, opts, innate and ascend are real combat stats, not just tooltip text.

## Local balance (sampled, not captured) — `server/data/equip-upgrade.json`

None of the odds, costs or stat values were captured (the client carries only panel text and the
opcode tables). Every curve is this server's own, flagged LOCAL like the EXP, respawn and Đồ Đằng
engrave rules. Rates are per ten-thousand (the unit `weapon.json` upgrade rows use). Design intent:
**difficulty rises with level** (more material, more copper, lower success) and **the stat gain per
level rises too**.

**Cường hóa** (max +15), indexed by current level:

| level | 0 | 5 | 10 | 14 |
|---|---|---|---|---|
| success | 100% | 65% | 23% | 5% |
| đồng | 2 000 | 48 000 | 330 000 | 1 300 000 |
| Đá Thăng Cấp (1004) | 1 | 4 | 12 | 27 |
| +atk this step (weapon) | 4 | 13 | 38 | 80 |

Failure scheme: below `safeLevel 6` a failure keeps the level; from +6 up a failure drops one level,
unless a **Hồn Phù (1006)** is held, which is consumed to hold the level. **Đá May Mắn (1011)** raises
the rate by +500 per crystal (C701 `extra` = how many to spend, capped at 10).

**Tẩy luyện**: Đá Tinh Luyện (1003) + 50 000 đồng; rolls 2-5 lines of random types (5 so Bùa May Mắn, which needs five lines of one type, can be reached; see luckycard.cjs) with values scaled
by the item's `limitGrade`. 100% produces a result (no destroy); the player keeps new or old via the
Confirm.

**Khảm ngọc**: free, 100%, up to 5 sockets. Gem → stat (LOCAL): 6101 Hồng Ngọc +30 atk, 6102 Mã Não
+200 hp, 6103 Lam Thủy Tinh +100 mp, 6104 Phỉ Thúy +25 def, 6105 Trân Châu +18 dodge, 6106 Hắc Noãn
+18 crit.

**Thiên sinh** (max 10): Đá Dưỡng Thiên (1021); gives crit/dodge/hp per level. **Thăng cấp** (max 5):
Đá Huyền Tinh (9109); a large flat atk/def/hp per level.

### Material substitutions (catalog-honest)

The server consumes only **real catalog item ids**. Two captured ids are **absent** from the local
catalog and are substituted (named in the data file):

- reroll material **Tẩy Luyện Thạch (x.Wash 1002)** → **Đá Tinh Luyện (1003)**;
- ascend irons **Thượng Cổ Huyền Thiết (9354) / Thần Thiết (9356)** → **Đá Huyền Tinh (9109)**.

Everything else (Đá Thăng Cấp 1004, Đá May Mắn 1011, Hồn Phù 1006, Đá Dưỡng Thiên 1021, gems
6101-6106) is a real catalog id.

## Admin

`actions.cjs` adds an **`equip-forge`** action: `{ slot, stars?, innate?, ascend?, gems?: [ids], opts?:
[{type,val}] }`. It writes through the module's pure setters (`setStars/setInnate/setAscend/setGems/
setOpts`), so an admin edit is clamped to the same LOCAL caps and can only use real gem ids. It is a
`live` action — `app.cjs refresh()` re-pushes the item records and the sheet, so the edit lands in a
running game.

## Integration notes

- **gameplay.cjs**: construct `equipUpgrade`, chain its `handle` right after `tuteng.handle` (so op 14
  stays with Đồ Đằng), fold `equipUpgrade.bonuses(r)` into `stats()`, export it.
- **codec.cjs**: `...equipUpgradeSizes` (701/703/704/710/711/717 = 7) added to the per-module block.
- **inventory.cjs**: the shared `writeInstanceTail` helper (exported) emits the variable-length
  stars/opts/gems/innate/ascend record; `snapshot`, `body` and `writeItem` call it.
- Everything persists on `role.inventory.slots[]` (plain arrays/objects), so it round-trips through
  the JSON/MySQL checkpoint unchanged.
