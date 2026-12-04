# Lực chiến (combat power)

## What the client ships (build 7c1bebf98598)

The combat-power UI is three chunks, decoded with `server/scripts/decode-chunk.cjs`:

- `m-suc-manh-RFDUU47W.js` — the "sức mạnh" profile panel. Labels (Chinese in the string table):
  `战斗力评定` (combat-power rating), `综合战力评定：` (comprehensive rating), `战力排名：`
  (combat-power ranking), plus `姓名/等级/门派/帮派/配偶` (name/level/party/guild/spouse). Its render
  function `ht(O)` reads everything out of `O.game.power.window` — it computes nothing.
- `chunk-FWJWP3DG.js` — the detailed breakdown helper (imported by the panel). It enumerates the
  contributions as display labels only: `基础战斗力`(base) / `装备战斗力`(equipment) / `武学战斗力`(martial) /
  `坐骑战斗力`(mount) / `神兵战斗力`(divine weapon) and the per-system `...加成` lines (等级/潜能点/肉身/
  独孤九剑/降龙十八掌/丹田/玉佩/宝石/弓箭/暗器/洞箫/配偶/护身符/战纹). Its builder `j(K,Q)` pairs each
  label with `K[field]` — again a renderer, with **no weight constants** (`grep` for `*<number>` finds none).
- `chunk-TSEFZ7XH.js` — the small popup "查看战斗力" ("Xem lực chiến"), with stat rows
  `攻击/防御/攻击速度/生命上限/暴击/闪避`. Its button handler is
  `onPower: () => az() && bus.emit('power:open', {id})`.

So opening the power UI is a **client event** (`power:open {id, rank}`, emitted by `chunk-TSEFZ7XH` and
the ranking rows in `chunk-PEL3CA2I`), not a network packet. The panels only ever **display a supplied
number**; the client carries no per-stat weighting.

## Request / response actually on the wire

There is **no dedicated combat-power opcode**. The only server-visible request/response that carries a
rankable power number — and other players' power, for inspect — is the ranking protocol, decoded in
`chunk-D2HUG73V.js`:

```
requests  (enum b): Catalog 500 (0x1f4)  List 501 (0x1f5)  Stats 502 (0x1f6)  Player 503 (0x1f7)
responses (enum h): Catalog 510 (0x1fe)  List 511 (0x1ff)  Stats 512 (0x200)  Player 513 (0x201)  Equip 1780 (0x6f4)
```

The List response (511) row reader in that chunk is:

```
{ id: i32, name: str, value: f64, rank: u16, guild: str }
```

Combat power rides the `value` (f64) column on its own board.

(For reference, the Player/inspect response 513 is `{id:i32, online:u8, like:i32, dislike:i32}` and 1780
is the inspected player's equipment — neither carries combat power, so inspecting a player's power is done
through the ranking value, not 513.)

## Server implementation

- `server/src/gameplay/combat-power.cjs` — `compute(role, stats)` returns one integer from the SAME stats
  the server already computes in gameplay `stats()` (atk/def/hp/mp/pp/crit/dodge, which already fold in
  skill-stats, appearance realm, gear, mounts, công pháp and rèn trang bị) plus level.
- `server/src/gameplay/ranking.cjs` — a new board `{id:8, name:'Lực chiến', column:'Lực chiến',
  value:r=>power(r)}`. The client's board Catalog (510) advertises it; List 501→511 returns each player's
  power as the f64 `value`; Stats 502→512 returns the player's own rank on that board.
- `gameplay.cjs` exposes `power(r) = combat-power.compute(r, stats(r))`; `app.cjs` injects it into ranking.

### LOCAL formula (not decoded — the client carries no weights)

```
power = atk*2 + def*2 + hp*0.2 + mp*0.1 + pp*0.5 + crit*4 + dodge*4 + level*10   (floored, >= 0)
```

The weights are a documented LOCAL balance constant (`combat-power.cjs` `WEIGHTS`), marked as such per the
repo data-fidelity rule, because the weighting is server-side and this client does not carry it. The
INPUTS are strictly the server's own stats, so the number stays consistent with everything else the
server reports (sheet 380, self 113).

## Showing it / inspect

- The player sees their own power as their row + `mine` rank when the "Lực chiến" board is opened
  (List 501 → 511 includes the requester's row and rank; Stats 502 → 512 gives the self rank).
- Inspecting another player's power is the same List response: every row is another player's
  `{name, value=power, rank}`.
