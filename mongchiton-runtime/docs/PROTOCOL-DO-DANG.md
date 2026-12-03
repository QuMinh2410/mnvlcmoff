# Đồ Đằng protocol (totem warpaints and the attribute swap card)

Read out of the original client, build `7c1bebf98598`. Unlike Binh khí, this system keeps both its
opcode tables and both its readers **inline in `main.js`** — the panel chunk
`m-the-do-dang-CFQ7VR5C.js` only decodes to the UI's own class names and the text keys. Recover
them with `node server/scripts/decode-chunk.cjs <chunk.js> 12000`; see `docs/CLIENT-CHUNKS.md`.

Where each piece lives:

| piece | location | symbol |
|---|---|---|
| outbound opcodes | `main.js` | `v_ = {Info: 0x463, Use: 0x464}` |
| inbound opcodes | `main.js` | `sk = {Open: 0x465, Info: 0x466, Result: 0x467}` |
| warpaint list | `main.js` | `ik = [[1,"#青龙战纹"],[2,"#朱雀战纹"],[3,"#白虎战纹"],[4,"#玄武战纹"]]` |
| inbound readers | `main.js` | `RG` (Info), `BG` (Result) |
| per-item storage | `chunk-LTSCT4IL.js` | item instance reader `I`, fields `cvType` / `cvVal` |
| engrave opcodes | `chunk-XO7GRDPU.js` | `e` (packet ids), `r` (op numbers), `x` (material item ids) |

Text and the attribute caps are in `resolved-data/client-data/tuteng.json`; the equip module's
Vietnamese strings for the same system are in `resolved-data/client-data/equip.json`
(`ItemTipData#图腾属性` → "Thuộc tính Đồ Đằng", `#青龙战纹` … `#玄武战纹`).

All integers are big-endian, like the rest of the protocol (`network/codec.cjs`).

## The four warpaints

`ik` and `$st` in `main.js` give kind → name and effect:

| kind | name | effect | cap |
|---|---|---|---|
| 1 | Thanh Long Chiến (青龙战纹) | tăng tấn công (攻击力增强) | 5 % |
| 2 | Chu Tước Chiến (朱雀战纹) | phản đòn (反弹伤害) | 4 % |
| 3 | Bạch Hổ Chiến (白虎战纹) | bỏ qua phòng thủ (忽视防御) | 5 % |
| 4 | Huyền Vũ Chiến (玄武战纹) | giảm sát thương (伤害减免) | 4 % |

The caps are **not** in a numeric table. The only captured source is the panel's own guide line in
`tuteng.json`:

```
TutengShuxingTihuankaPanel#...  ->  "(Bỏ qua phòng thủ 5%, phản đòn 4%, giảm đòn 4%, tăng tấn công 5%)"
```

which lists them in the order its Chinese key spells out (忽视防御 / 伤害反弹 / 伤害减免 / 攻击),
i.e. kinds 3, 2, 4, 1. `server/src/gameplay/tuteng.cjs` parses that string rather than hardcoding
the numbers, so the values stay traceable to the capture.

## Where the attribute is stored — item instance, packet 241

The warpaint is not an `opts` row (those are types 1–9: attack, defence, crit, dodge, hp, mp, pp).
It has two dedicated bytes near the end of every item instance. The reader in
`chunk-LTSCT4IL.js` is:

```
i16 slot · i32 id · i32 count · u8 quality · u8 flags
i32 dur · u8 innate
u8 nStars  · nStars × u8
u8 nOpts   · nOpts × (u8 type, i32 val)
i32 durMax
u8 nGems   · nGems × (i32 id, u8 type, i32 val)
u8 cvFlags        <-- cvType = cvFlags & 0x3f; 0x80 = chiến hồn, 0x40 = gem lock
u8 cvVal          <-- whole percent
u8 ascend
[flags & 0x02] amulet: i32 skill · u8 level · u8 n · n × (i32 id, …)
```

`flags` bit 0 is bind, `0x80` is "gem slots full", `0x02` means the amulet block follows.
`inventory.cjs`'s `writeItem` already emits all fourteen fields in this order — it just writes
`u8(0).u8(0)` where `cvFlags` / `cvVal` belong.

## Thẻ Đồ Đằng (attribute swap card) — C 1123 / 1124, S 1125 / 1126 / 1127

| id | dir | body | meaning |
|---|---|---|---|
| 1123 | C | `i16 slot` | ask for the warpaint on the bag item in `slot` |
| 1124 | C | `i16 slot` · `u8 kind` | swap that item's warpaint to `kind` |
| 1125 | S | — | open the panel (pushed when the card item is used) |
| 1126 | S | `u8 ok` · `i16 slot` · `u8 kind` | answer to 1123 |
| 1127 | S | `u8 ok` · `i16 slot` | answer to 1124 |

Panel behaviour, straight from the module in `main.js`:

- The panel never opens itself. It opens on **S1125**, and only after `data/tuteng.json` has
  loaded. It also closes itself on `self:info` and on socket close.
- Putting an item in sends **C1123**. The client ignores **S1126** unless `ok === 1`, the window is
  visible and `slot` equals the slot it last asked for; it then reads the item out of its own bag
  store, so the server does not resend the item.
- Pressing Đồng ý sends **C1124**. The client refuses locally when no kind is picked, when the
  picked kind equals the current one (message `#请替换其他属性战纹！`) and when no item is loaded.
- On **S1127** with `ok === 1` the client re-sends **C1123** for the same slot, which is how the
  panel refreshes. An `ok === 0` result is dropped silently, so a refusal needs a notice (112)
  as well.

The card's own **item id is not in any captured table** (`original-mall.json` has 9108 "Đồ Chiến
Văn", the engrave material, but not the swap card). `tuteng.cjs` therefore takes `cardItemId` as a
factory dep: with the default `0` the swap consumes nothing and is labelled local balance.

## Where the attribute comes from — equipment engraving (implemented)

The attribute itself is created by the **equip** module's "khắc chiến văn" operation, which is a
different system (strengthen / restar / reroll / engrave / gems / synth / ascend all share one
packet family). Its tables are in `chunk-XO7GRDPU.js` and are recorded here so a future equip
module does not have to re-derive them:

- packet ids `e`: `Info 700`, `Strengthen 701`, `Restar 702`, `Reroll 703`, `Innate 704`,
  `Rows 705`, `Values 706`, **`Engrave 707`**, `Agree 708`, `GemMerge 709`, `GemInlay 710`,
  `GemRemove 711`, `GemAdvance 712`, `Synth 713`, `RepairInfo 714`, `Repair 715`,
  `AscendInfo 716`, `Ascend 717`, `OrangeMake 1360`, `OrangeReset 1361`, `AscendTip 1362`.
- inbound `t`: `Info 720`, `Bar 721`, `Result 722`, `Confirm 723`, `GemMerge 724`,
  `RepairInfo 725`, `RepairDone 726`, `AscendInfo 727`, `AscendResult 728`, `Panel 1370`,
  `AscendTip 1371`.
- op numbers `r` (the `u8 op` the Info/Agree packets carry): `Strengthen 1`, `Restar 2`,
  `Reroll 3`, `Synth 5`, `GemMerge 8`, `GemInlay 11`, `Rows 12`, `Values 13`, **`Engrave 14`**,
  `Innate 15`, `GemMergeAll 16`, `GemAdvance 18`, `OrangeMake 27`, `OrangeReset 28`.
- material item ids `x`: `Diamond 1001`, `Wash 1002`, `Refine 1003`, `Upgrade 1004`,
  `StarCharm 1005`, `SoulCharm 1006`, `Lucky 1011`, `Innate 1021`, **`Totem 9108`**,
  `Mystic 9109`, `Jade 9119`, `AncientIron 9354`, `DivineIron 9356`, `OrangeMake 9168`,
  `OrangeReset 9169`.

Bodies, from the store class in `main.js`:

- C 700 Info: `u8 op` · `i16 slot` · `i32 extra`
- C 707 Engrave (and every other `start`): `i16 slot` · `i32 material` · `u8 extra`
- C 708 Agree: `u8 op` · `i16 slot` · `u8 yes`
- S 720 Info: `u8 op` · `i16 slot` · `i32 itemId` · `i32 rate` · `i32 cost` · `i32 material` ·
  `i32 count` · `i32 reward` · `i32 extra`
- S 721 Bar: `u8 op` · `i32 ms`
- S 722 Result: `u8 op` · `u8 ok` · `i16 slot`
- S 723 Confirm: `u8 op` · `i16 slot` · old · fresh, where each list is
  `u8 n` · n × (`u8 type`, `i32 val`, `i32 max`)

For `op === Engrave` the client renders those `type` values through `$st`, i.e. as warpaint kinds
1–4 with `+val%`, and the `max` field is the per-kind cap — the same 5/4/5/4 the panel guide quotes.

### What the captured panel text settles

`equip.json#text` carries the whole engrave panel in Vietnamese, and it answers most of the
questions the opcode tables leave open. `tuteng.cjs` reads these strings rather than restating
them, so the behaviour stays traceable:

| key | string | what it fixes |
|---|---|---|
| `ZhanWenKeHua_Mediator#图腾战纹` | "`$1` Đồ Chiến Văn" | the material is **9108**, and the panel prints the required count |
| `EquipZanWenKeHuaCanvas#战纹刻画成功` | "… Trang bị đã khắc chiến văn vẫn có thể khắc lại / Khắc thành công sẽ tạo thuộc tính **ngẫu nhiên**" | re-engraving is legal, and a success rolls a **random** warpaint kind |
| `ZhanWenKeHua_Mediator#战纹新属性生成替换` | "Thuộc tính Chiến Văn cũ: `$0`  Thuộc tính Chiến Văn mới: `$1`  Đổi không?" | the result goes through the old/new **Confirm** (S723) and the player answers with **C708** |
| `EquipZanWenKeHuaCanvas#战纹刻画失败` | "Thao tác thất bại, trang bị sẽ bị mất đi / Dùng Hồn Phù có thể giữ lại trang bị" | a failure **destroys** the equipment; **1006** (Hồn Phù) preserves it |
| `EquipZanWenKeHuaCanvas#是否使用镇魂符` | "Sử dụng Hồn Phù" | the panel's only extra toggle — i.e. what C707's `u8 extra` carries |
| `EquipZanWenKeHuaCanvas#成功装备绑定` | "Khắc chiến văn thành công, trang bị sẽ khóa" | success binds the equipment |
| `ZhanWenKeHua_Mediator#无法纹刻图腾属性` | "Trang bị thuộc tính trắng, không thể khắc thuộc tính đồ đằng." | the original refused **white-quality** gear |

The white-quality refusal is **original behaviour, deliberately not enforced on this server**:
`inventory.cjs` carries no per-item quality and `writeItem` reports every instance as quality 0,
so enforcing it would make engraving permanently unreachable. It is documented here rather than
implemented. Equipment binding is also a no-op here for the same reason — `writeItem` already
sets the instance flags byte to `1`, i.e. bound, for every item.

### The flow `tuteng.cjs` implements

1. **C700 op 14** `u8 14 · i16 slot · i32 extra` → **S720** with `itemId`, the success `rate`, the
   copper `cost`, `material` = 9108 and the required `count`. `reward` and the trailing `extra`
   are sent as `0`: the first because a failed engrave refunds nothing, the second because the
   panel's use of that field for op 14 was not recovered.
2. **C707** `i16 slot · i32 material · u8 extra` → charge, then roll. `material` is accepted as
   `0`, `9108` or `1006`; `extra !== 0` (or `material === 1006`) means "use a Hồn Phù".
   - failure → **S722** `ok 0`, the equipment is destroyed unless the charm was used, plus a 112
     notice built from the captured failure string.
   - success → **S723** with the old attribute and the fresh one, each as `u8 present · u8 kind ·
     i32 val · i32 max`.
3. **C708 op 14** `u8 14 · i16 slot · u8 yes` → `yes` writes `cvType`/`cvVal`, `no` keeps the old
   attribute (the materials stay spent either way). Both answer **S722** and then re-send S720 so
   the panel's cost line refreshes.

Only ops `14` are claimed on 700 and 708; every other op of the equip family falls through
`tuteng.handle` untouched, so a future equip module can take them.

### Local balance in the engrave path (sampled, not captured)

None of the odds or costs were captured. These three curves are this server's own, flagged in
`tuteng.cjs` the same way the EXP and respawn formulas are. They are indexed by the warpaint's
**current** whole percent (`0` = none yet), so each step up is dearer and less likely — the
"cảm giác nâng cấp" the owner asked for. Rates are per ten-thousand, the unit the captured
`weapon.json` upgrade rows use.

| step (current %) | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| success rate | 90 % | 70 % | 50 % | 35 % | 20 % | 12 % |
| đồng | 50 000 | 150 000 | 400 000 | 1 000 000 | 2 500 000 | 5 000 000 |
| Đồ Chiến Văn (9108) | 1 | 2 | 3 | 5 | 8 | 12 |

The fresh **kind** is a random pick over the four warpaints (captured). Its **percent** is
`min(cap(kind), current + 1)` — a deterministic one-step climb, which is sampled: the original
rolled the value randomly too, and a flat climb is what makes the cost curve above read as a
progression instead of a lottery. A Hồn Phù costs exactly `1`, which is also sampled (the panel
shows the charm slot but no count).

Non-quest gates that stay: the copper and material costs, and nothing else — engraving has no
captured level requirement, so none is imposed.

`module.exports.engrave` re-exports `{MAT_TOTEM, MAT_SOUL, OP_ENGRAVE, RATE, COPPER, MATERIAL}`
so a test or an admin screen reads the same numbers.

## Notes for the server module

- `cvType` is masked with `0x3f` on read and written back as a plain kind, so the chiến hồn
  (`0x80`) and gem-lock (`0x40`) bits an original save may carry are preserved by never touching
  them — `tuteng.cjs` writes the kind directly, which is correct for locally created attributes.
- The swap is only legal on an attribute already at its cap (the panel guide states this and the
  client's "đạt đến tối đa" text repeats it). The new attribute lands at the *new* kind's cap;
  the original value after a swap was not captured, so that choice is labelled local balance.
- Summing several worn warpaints is also local balance: `bonuses()` adds the percentages per kind
  over the worn slots (`slot < 100`) and clamps each item to its cap.
- `validate()` in `network/codec.cjs` must learn the fixed inbound sizes, or a mismatch closes the
  socket.

## Integration checklist

**Factory deps** (`require('./gameplay/tuteng.cjs')({ … })`):

| dep | required | use |
|---|---|---|
| `send` | yes | `send(ws, id, w => …)` from app.cjs |
| `save` | yes | marks the checkpoint dirty after a swap |
| `inventory` | no | `snapshot(ws)` / `body(ws)` so the tooltip refreshes |
| `cardItemId` | no | item id of Thẻ Đồ Đằng; `0` (default) = swap consumes nothing |
| `destroyOnFail` | no | `true` (default) is the captured behaviour; `false` softens it so a failed engrave only wastes the materials |
| `barMs` | no | duration for the optional S721 progress bar; `0` (default) = do not send it, because no duration was captured |
| `random` | no | test seam, defaults to `Math.random` |

The engrave path spends `role.copper` and the two captured materials straight out of the bag, so
it needs no extra dep.

**Wiring in `gameplay.cjs`**: chain `tuteng.handle` like the other subsystems, and hook
`tuteng.use(ws, item)` into `inventory`'s `useMount`-style item-use chain so using the card pushes
S1125. `login` is a no-op (the panel is push-opened).

**Packet ids with fixed body sizes for `validate()`**:

```js
const tutengSizes = { 1123: 2, 1124: 3, 700: 7, 707: 7, 708: 4 };
```

(`module.exports.packets.sizes` in `tuteng.cjs` is the same map. `codec.cjs` currently lists only
`1123`/`1124`; the three equip ids have to be added, and they are safe for a future equip module
because every `Info` body in that family is `u8 op · i16 slot · i32 extra`, every `start` body is
`i16 slot · i32 material · u8 extra`, and every `Agree` body is `u8 op · i16 slot · u8 yes`.)

**`inventory.cjs` change the coordinator must make** (not touched by this module): `writeItem`,
`snapshot` and `body` currently write `u8(0).u8(0)` for `cvFlags` / `cvVal`. They must write
`u8((it.cvType || 0) & 0x3f).u8(it.cvVal || 0)` or the client never shows the attribute.

**Role fields an admin panel would edit** — all of them live on the inventory item, not on the
role root:

| field | type | meaning |
|---|---|---|
| `role.inventory.slots[].cvType` | `u8`, 0 or 1–4 | warpaint kind (0 = none) |
| `role.inventory.slots[].cvVal` | `u8`, 1…cap | whole percent, capped 5/4/5/4 by kind |

An action should validate the kind against `tuteng.caps()` and clamp through `tuteng.set(item,
kind, value)`, which returns a Vietnamese error string or `null`. `tuteng.engraveCost(value)`
returns `{step, rate, copper, count}` if a panel wants to show the sampled curve.
