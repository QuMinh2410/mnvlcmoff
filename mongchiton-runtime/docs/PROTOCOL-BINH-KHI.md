# Binh khí protocol (Ám khí, Cung, Ống Tiêu)

Read out of the original client, build `7c1bebf98598`. Outbound opcodes come from the store methods
in `main.js`; inbound layouts from the reader functions it imports out of `chunk-X7RXBXQZ.js`
(`xe`, `be`, `ve`, `Te`, `ke`, `ye`, `Oe`, `Be`, `Ae`, `Se`, `Nt`, `Et`). Recover both with
`node server/scripts/decode-chunk.cjs <chunk.js>`; see `docs/CLIENT-CHUNKS.md` for the method.

Balance data for all three lives in `resolved-data/client-data/weapon.json`
(`hidden` 28 grades, `bow` 8 grades, `arrows` 18, `bowSkills` 7, `dongxiao` 28, `xiaoSkills` 7,
`buffs` 6, `items` 10, `props`).

Every request is `u8 op` first. `op 100` is the original server's dev grant; the local server should
refuse it. All integers are big-endian, like the rest of the protocol (`network/codec.cjs`).

## Ám khí — C 780, S 781 / 782 / 783 / 792

| op | body after op | meaning |
|---|---|---|
| 1 | — | request state |
| 2 | `u8 on` | equip / unequip |
| 3 | `u8 count` | tăng tốc tu luyện, spends `count` × Đá Tăng Tốc |
| 4 | `u8 0` | upgrade a grade |
| 6 | — | unseal (mở phong ấn) |
| 7 | `i32 roleId` | inspect another player |

- **S781 state**: `u8 have` · `i32 id` · `i32 progress` · `i32 level` · `i32 levelMax` · `i32 luck` ·
  `u8 use` · `u8 attr` · `u8 unsealed` · `u8 nowKf` · `i32 skill` · `u8 needUpgrade`
- **S782 result**: `u8 op` · `u8 status` · `u8 next` · `i32 value`
- **S783 view**: `u32 roleId` · `str name` · `i32 id` · `i32 progress` · `i32 level` · `i32 levelMax` ·
  `u8 use` · `u8 attr` · `u8 unsealed` · `i32 atk`
- **S792 fire**: `i32 level` · `u32 owner` · `u8 n` · n × `u32 target`

## Cung — C 784, S 785 / 786 / 787 / 793

| op | body after op | meaning |
|---|---|---|
| 1 | — | request state |
| 2 | `u8 lucky` | upgrade, `lucky` extra luck stones |
| 3 | `u8 on` | equip / unequip |
| 4 | `u8 slot` · `i32 arrowId` | load arrows into a quiver slot |
| 5 | `u8 slot` | unload a quiver slot |
| 6 | `i32 skillId` | learn a tiễn thuật from its bí kíp |

- **S785 state**: `i32 id` · `u8 use` · `u8 visible` · `i32 lucky` · books: `u8 n` + n × `i32` ·
  slots: exactly two × (`i32 item`, `i32 count`)
- **S786 result**: `u8 op` · `u8 status` · `i32 value`
- **S787 view**: `u32 roleId` · `str name` · `i32 id` · `u8 use` · books · slots (as above)
- **S793 fire**: `u8 kind` · `i32 skill` · `u32 owner` · then `kind === 3` ? `u32 target` :
  (`i16 x`, `i16 y`)

## Ống Tiêu — C 788, S 789 / 790 / 791

| op | body after op | meaning |
|---|---|---|
| 1 | — | request state |
| 2 | `i32 count` | tu luyện, spends `count` × Thăng Đoạn Thạch |
| 3 | `u8 0` | upgrade a grade |
| 4 | `u8 on` | equip / unequip |

- **S789 state**: `u8 id` · `i32 progress` · `i32 luck` · `u8 use` · `u8 visible` · `u8 state` · `u8 next`
- **S790 result**: `u8 op` · `u8 status` · `i32 value` (same reader as the bow result)
- **S791 view**: `u32 roleId` · `str name` · `u8 id` · `i32 progress` · `u8 use`

## Notes for the server module

- The client opens the panel by sending op 1 on all three; answer with the state packet or the panel
  closes itself.
- `levelMax` for Ám khí is `hidden[grade].mastery`; `props.xiaoStonePoints` (50) is how much one
  Đá Tăng Tốc adds, and `props.hiddenTriggerCount` / `props.hiddenAttack` drive the proc.
- Upgrade costs are per-row in the table: Ám khí uses `upCopper`, `upZhenqi`, `upGoodsId`,
  `upGoodsCount`, `upRate`, `upMinCnt`, `upMaxCnt`; the bow uses `copper`, `goodsId`, `goodsCount`,
  `rate`, `upMin`, `upMax`; Ống Tiêu uses `copper`, `goodsId`, `goodsCount`, `successRate`,
  `realRate`, `minLucky`, `maxLucky`.
- Success rates are per ten-thousand in the captured rows (`upRate: 3000` = 30%).
- `validate()` in `network/codec.cjs` must learn the fixed inbound sizes, or a mismatch closes the
  socket.

## Corrections and additions (from writing `gameplay/weapon.cjs`)

Everything below was read out of the same build, 7c1bebf98598: the op tables from the store class in
`main.js` (its method names decode to `requestHidden` / `hiddenUse` / `hiddenTrain` /
`hiddenUpgrade` / `hiddenAttr` / `hiddenUnseal` / `hiddenGrant` / `viewHidden`, plus the matching
`bow*` and `xiao*` sets), the readers and constants from `chunk-X7RXBXQZ.js`.

### Two more server packets

`me` in `chunk-X7RXBXQZ.js` maps sixteen ids, not fourteen:

- **S794 `S.WeaponBag`** (reader `_e`): `u8 n` · n × (`i32 itemId`, `i32 count`). This is what the
  panel's `store.count(id)` reads, so every cost it displays stays greyed out until this arrives.
- **S795 `S.WeaponFeatures`** (reader `Ie`): `u8 anqi` · `u8 bow` · `u8 xiao`. `features[tab] !== false`
  is the panel's per-tab enable flag.

### Complete op tables, with body sizes

Sizes are the whole body including the leading `u8 op`.

| C 780 Ám khí | body | size |
|---|---|---|
| 1 request | — | 1 |
| 2 use | `u8 on` | 2 |
| 3 train | `u8 mode` | 2 |
| 4 upgrade | `u8 0` | 2 |
| 5 attr | — | 1 |
| 6 unseal | — | 1 |
| 7 view | `i32 roleId` | 5 |
| 100 grant | — | 1 |

| C 784 Cung | body | size |
|---|---|---|
| 1 request | — | 1 |
| 2 upgrade | `u8 lucky` | 2 |
| 3 use | `u8 on` | 2 |
| 4 install | `u8 slot` · `i32 arrowId` | 6 |
| 5 uninstall | `u8 slot` | 2 |
| 6 learn | `i32 bookItemId` | 5 |
| 7 view | `i32 roleId` | 5 |
| 100 grant | — | 1 |

| C 788 Ống Tiêu | body | size |
|---|---|---|
| 1 request | — | 1 |
| 2 train | `i32 count` | 5 |
| 3 upgrade | `u8 0` | 2 |
| 4 use | `u8 on` | 2 |
| 5 show | `u8 on` | 2 |
| 6 view | `i32 roleId` | 5 |
| 100 grant | — | 1 |

- Ám khí **op 5** (`hiddenAttr`) and **op 6** (`hiddenUnseal`) are not wired to any button in this
  build's panel; only the store exposes them. Op 5 takes no argument, so it is a toggle of the
  `attr` flag the state packet reports.
- Ám khí **op 3** is a *mode*, not a count: the "tu luyện" button sends 1 and the "dùng hết" button
  sends 2. (The Ống Tiêu equivalent really is a count — its button sends
  `Math.max(1, store.count(xiaoStone))`.)
- Cung **op 2** `lucky` is 0 from the normal upgrade button and 2 from the "dùng Thần" button, which
  is gated behind a one-time `godAsk` confirmation.
- Cung **op 6** receives the *item id of the bí kíp*, not the skill id (`bowLearn(I.id)` where
  `I = {id, bookName: data.itemName(id)}`). The captured table has no book item ids at all, only
  `bookName` / `bookIcon`, so `weapon.cjs` treats the bí kíp item id as equal to the skill id
  (57001–57007) until real ids turn up.

### Material item ids

`chunk-X7RXBXQZ.js` freezes them:

    A = Object.freeze({ hiddenStone: 0x2391, advanced: 0x2452, godTendon: 0x24b1, xiaoStone: 0x23b5 })
    //                               9105                 9298               9393               9141

That corrects the note above: **Ám khí op 3 spends Đá Ám Khí (9105)**, and it is **Ống Tiêu op 2**
that spends Đá Tăng Tốc-Tiêu (9141). `props.xiaoStonePoints` (50) is the progress one stone adds and
applies to both. Thăng Đoạn Thạch (9142) is not a training stone — it is the Ống Tiêu rows' own
`goodsId`, i.e. the *upgrade* material.

**Nguyên liệu cao cấp (9298) substitutes for the upgrade material in all three systems**: every
panel checks `count(goodsId) + count(advanced) >= goodsCount`. The bow drops the substitute from
step 7 on (`jt` in the chunk and `Tn` in the panel are both 7), and that is also where it stops
showing a success rate, because `bow[7].rate` is 10000.

### Level gates

`se = Object.freeze({ anqi: 0xe, bow: 0x3c })` and, for the flute, `data.props.xiaoLevel || 0x44`.
So **Ám khí 14, Cung 60, Ống Tiêu 68**. The panel also refuses the Ám khí tab until `hidden.have`
and the Cung tab until `bow.id > 0`.

### What the panel does with luck, rate, status and next

- Rate bar: Ám khí `upRate / 10000`, Cung `rate / 10000`, Ống Tiêu `successRate * 100 / 10000`.
  `successRate` is therefore only the *displayed* percentage; `realRate` is the per-ten-thousand
  figure and the one a server should roll against (they differ — grade 1 shows 20% with
  `realRate: 5000`).
- Luck bar maximum: Ám khí `upMaxCnt * 5`, Ống Tiêu `maxLucky`. The Cung panel prints `lucky` as a
  bare number with no bar, so it exposes no cap.
- The panel's own hint is "Nâng cấp thất bại sẽ tăng điểm may mắn", and on closing it reminds the
  player that the luck is kept (`luckKept`). Luck therefore accumulates on failure and persists.
- `status`: 1 success, 0 failure; the module uses 2 for "refused". The auto-upgrade loops retry every
  300 ms while Ám khí reports `next === 2`, the Cung reports `status === 0`, and the Ống Tiêu reports
  `state === 2 && next === 2` on its *state* packet. A failed upgrade must therefore leave the
  mastery and `needUpgrade` flags untouched, or the auto loop stops.
- Ống Tiêu `state`: 0 none, 1 training, 2 mastery full (only 2 opens the upgrade window).

### Local formulas in `weapon.cjs` (not original data)

The table gives the numbers, not the rules, so these are this server's own balance, flagged in the
code the same way the EXP and respawn formulas are:

1. **Luck**: `chance = min(10000, rate + min(luck, cap))`; a failure adds `max(1, gain)` luck, capped
   at `cap`; success resets it. Columns used — Ám khí `upRate` / `upMinCnt` / `upMaxCnt * 5`, Cung
   `rate` / `upMin` / `upMax`, Ống Tiêu `realRate` / `minLucky` / `maxLucky`. There is no
   guaranteed-success pity.
2. **Ám khí proc damage**: `max(1, floor(attack * coef / 1000))`, with `props.hiddenTriggerCount`
   (1000, per ten-thousand) as the trigger chance, `attackTargets` as the target cap and `coolMs` as
   the cooldown. `props.hiddenAttack` (8888) is the original table's reference attack; the local
   curve does not use it except as the divisor for the inspect packet's display `atk`
   (`floor(hiddenAttack * coef / 10000)`).
3. **S781 `level` / `levelMax`**: `hidden` has 7 grades × 4 sub-levels (`id` 1..28). `level` is the
   current sub-level `id` (1..28) and `levelMax` is the grade's final sub-level `id` (4, 8, …, 28).
   Training (`C780 op 3`) and combat procs (`weapon.fire`, +1 per proc) auto-advance sub-levels
   within the current grade until `level === levelMax` and `progress === mastery`, at which point
   `needUpgrade = 1` and the client enables the "Nâng cấp" button (`level < 28`).
4. **Cung "dùng Thần"**: 1 × Long Thú Cân (Thần) (9393) plus the row's copper for a guaranteed step.
   The table carries no cost for that button.
5. **Ám khí unseal**: 1 × Đá Mở Khóa Ám Khí (9654). The item exists in `weapon.json`'s `items`, the
   cost does not.
6. **Arrows**: op 4 moves the whole bag stack of that arrow id into the quiver slot and op 5 returns
   it; the original per-shot consumption is not captured.

### Items still missing from `inventory.cjs`

`1201`, `1227`, `9104`, `9105`, `9141` and `9142` already exist in the catalog, so Ám khí training,
Ám khí upgrades, Cung upgrades and Ống Tiêu training all work today. These do not exist yet, so the
paths that need them refuse with "Không đủ …" until someone adds definitions: `9107` (Bia Thần Kỳ),
`9298` (Nguyên liệu cao cấp), `9393` (Long Thú Cân Thần), `9654` (Đá Mở Khóa Ám Khí), the 18 arrows
`31101`–`31306`, the 7 bí kíp, the 8 bow items `114101`–`114801` and the 7 flute items
`118101`–`118701`.

## Integration checklist

What the coordinator has to wire up for `server/src/gameplay/weapon.cjs`.

**1. Factory deps** — `require('./weapon.cjs')({ … })`:

| dep | required | what for |
|---|---|---|
| `send` | yes | the usual `send(ws, id, fn)` |
| `save` | yes | called after every mutation |
| `onChange` | no | post-change refresh; mirror the `meridian` one (`sheet`, `self`, `inventory.snapshot`, appearance 116) |
| `inventory` | no | needs `.snapshot(ws)` and `.grant(r, id, count)`; without it, unloading a quiver slot silently drops the arrows |
| `world` | no | only to broadcast 792/793 to `world.observers(ws.entity)` |
| `roleById` | no | `id => role` for the inspect ops (780/7, 784/7, 788/6); without it those are ignored |
| `random`, `now` | no | test seams, default `Math.random` / `Date.now` |

**2. Dispatch** — chain `weapon.handle(ws, id, b)` in `gameplay.handle` next to `mounts.handle` /
`meridian.handle`; it claims only 780, 784 and 788. Call `weapon.init(r)` in `gameplay.init` after
`meridian.init` (meridian owns `r.zhenqi`, which the Ám khí upgrade spends `upZhenqi` from) and
`weapon.login(ws)` alongside `mounts.login` / `meridian.login`.

**3. `validate()` in `network/codec.cjs`** — the body size depends on the op, so one entry in `sizes`
will not do. Add:

    const weaponSizes = {
      780: { 1:1, 2:2, 3:2, 4:2, 5:1, 6:1, 7:5, 100:1 },
      784: { 1:1, 2:2, 3:2, 4:6, 5:2, 6:5, 7:5, 100:1 },
      788: { 1:1, 2:5, 3:2, 4:2, 5:2, 6:5, 100:1 },
    };
    if (weaponSizes[id]) {
      if (!b.length) throw Error("weapon length");
      const want = weaponSizes[id][b[0]];
      if (want !== undefined && b.length !== want) throw Error("weapon length");
    }

Unknown ops are deliberately left alone — the module answers them with a refusal instead of dropping
the socket. `weapon.handle` re-checks every size itself, so the two have to stay in agreement.

**4. Optional hooks**

- `weapon.bonuses(r)` → `{atk, def, hp, mp, sp, crit, attackSpeed, atkScale, defScale}` straight from
  the equipped bow/flute rows; add it to `gameplay.stats()` the way `meridian.add(r)` is added.
  `atkScale` / `defScale` are percentages in the table and are left for the caller to apply.
- `weapon.use(ws, item)` claims the bow and flute items (`114x01`, `118x01`) and grants the weapon;
  chain it from the inventory item-use path like `useMount`.
- `weapon.grant(r, 'hidden'|'bow'|'xiao', id)` is the hook for the Ám khí quest reward and for the
  admin panel.
- `weapon.fire(ws, attack, targetIds)` rolls the Ám khí proc, sends S792 and returns
  `{level, damage, targets, range, buffs}` for the caller to apply; `weapon.bowFire(ws, {kind, skill,
  x, y, target})` just sends S793. Neither touches HP on its own.

**5. Admin panel fields** (`admin/actions.cjs`, each `{run, live}`, errors via `AdminError`)

- `role.weapon.hidden` — `id` (1–28, `weapon.json` `hidden`), `progress` (0–`mastery`), `luck`,
  `use`, `attr`, `unsealed`.
- `role.weapon.bow` — `id` (1–8), `lucky`, `use`, `visible`, `books` (subset of 57001–57007, at most
  `bow[id].maxSkill`), `slots` (exactly two `{item, count}`, `item` one of the 18 arrow ids or 0).
- `role.weapon.xiao` — `id` (1–28, `weapon.json` `dongxiao`), `progress` (0–`mastery`), `luck`,
  `use`, `visible`.

After an edit the `live` half should re-send the states: `weapon.state(ws)` sends S795, S794 and all
three state packets in one go.

## Quest gates are not enforced on this server

The captured table says the first ám khí comes from a quest (`hidden[].method`:
"Nhiệm vụ ở [Trưởng Lão] nhận được"). Only one quest exists in the captured catalog
(`server/data/tasks.json`), so enforcing that would make the whole system permanently unreachable
here. `weapon.cjs` therefore grants grade 1 as soon as the character reaches level 14 (at login,
and through `gameplay/unlocks.cjs` the moment the level is reached), and only then — a grade already
earned is never reset. Granting on the request op alone does not work: the panel refuses the tab
while S781 reports "not owned" and only sends op 1 once a tab is open. The first bow is handled the
same way at level 60, because the panel's own tip says it came from the cấp-60 side quest
("Hoàn thành nhiệm vụ phụ tuyến cấp 60 có thể nhận được Cung tên"). See `docs/FEATURE-UNLOCKS.md`.

The **level gates stay**, because they are captured and they are the progression worth keeping:
ám khí 14, cung 60, ống tiêu 68. Below the gate the state packet still reports "not owned", so the
panel behaves exactly as the original does for a character who has not qualified yet.

Better bows and the flutes are still acquired by using their own items, as in the original.
