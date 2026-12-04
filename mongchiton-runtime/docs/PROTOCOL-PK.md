# PK protocol: chế độ PK, Thù/Báo thù, Ám sát, Tỷ võ, bùa bang mở PK

Read out of the original client, build `7c1bebf98598`. The PK plugin is `main.js a97({name:'pk'})`;
its rule table is `chunk-RULH24N7.js` (`fu` modes, `mu` who a mode may hit, `bu` the no-PK map check,
`ku` the guild-flag buff). Death/revive is `main.js Q4`. The Thích Khách Mật Lệnh / Báo Thù task
system is `chunk-BL6TMPPL.js`. Server modules: `server/src/gameplay/pvp.cjs`, `death.cjs`, `duel.cjs`,
`arena.cjs`. All integers are big-endian (`network/codec.cjs`). Decode chunks with
`server/scripts/decode-chunk.cjs`; see `docs/CLIENT-CHUNKS.md`.

## Opcodes

| id | dir | body | meaning |
|---|---|---|---|
| 800 `0x320` | C | `u8 mode` | set PK mode: 0 Hòa bình, 1 Tổ đội, 2 Bang hội, 3 Toàn thể |
| 810 `0x32a` | S | `u8 mode` · `u8 locked` | `locked=1` → "Bản đồ này cố định chế độ PK, không đổi được" |
| 811 `0x32b` | S | `u8 kind` · `u32 id` · `str name` | 1 "Bạn tấn công [name]", 2 "Bạn bị [name] tấn công" |
| 812 `0x32c` | S | `u32 id` | attack refused: client drops auto-attack and the target lock |
| 802 `0x322` | C | — | ask the enemy (Thù) list → S816 |
| 816 `0x330` | S | `u8 n` · n × enemy | the full enemy list |
| 803 `0x323` | C | `u32 id` | delete an enemy → S818 `0x332` `u32 id` |
| 804 `0x324` | C | `u8 kind` · `u32 token` · `u16 offset` · `u8 count` · `str query` | paged enemy search → S805 |
| 805 `0x325` | S | `u32 token` · `u8 flags` · `str query` · `u16 total` · `u16 offset` · `u8 n` · n × enemy | `Ht` |
| 817 `0x331` | S | enemy | one enemy row changed |
| 813 `0x32d` | S | `u8 0` · `u32 killerId` · `str name` · `u8 secs` · `u16 roses` · `u8 free` · `u8 mode` | death notice |
| 801 `0x321` | C | `u8 choice` | 0 = revive here, 1 = return to town |
| 814 `0x32e` | S | `u32 id` · `u8 left` | other player's revive countdown float (cosmetic; this server uses S111/S115) |
| 815 `0x32f` | S | `u32 id` | other player's revive effect (cosmetic; not sent) |
| 1947 `0x79b` | C | `i32 target` | **Avenge** (Báo thù): pursue a killer — `chunk-BL6TMPPL.js Ht.Avenge` |
| 1945 `0x799` | C | `u8 op` | **Reward** claim: 0 cisha, 1 fuchou, 2 refresh avenge — `Ht.Reward` |

`enemy` (`Gx`) = `u32 id` · `str name` · `i32 hate` · `u16 level` · `u8 online`.
Inbound sizes in `codec.cjs validate()`: 801→1, 1947→4, 1945→1 (800/802/803/804 are read by
`pvp.cjs` itself, which throws `pk length` on a bad body).

### Death-notice mode (S813 last byte)

The client reads it only when there are bytes left (`alo.left > 0`): `alq = u8()`,
`cisha = alq===1`, `tyvo = alq===3`; `alq===2` just closes the prompt. The revive UI (`Q4 alk`)
changes the item icon and the "Về thành" button label for cisha (Ám sát) and tyvo (Tỷ võ), but the
revive choice (C801) is the same. `server/src/gameplay/death.cjs` `died(ws, killer, mode)` sends it:
**0 field, 1 cisha, 3 tyvo**.

## PK rules (`chunk-RULH24N7.js`)

- **`mu(state, target)`** — who a mode may hit: peace (0) nobody; team (1) anyone not in your team
  (`vo`); guild (2) anyone not in your guild (`Co`); all (3) anyone. Only the attacker's mode matters;
  a peace-mode victim can still be hit.
- **`bu(scene, flag)`** — the no-PK map check: `scene.permitPvp === false && !flag` → "Bản đồ này cấm PK".
- **`ku(buffList, hasGuild)`** — the guild-flag buff, read off the **victim**'s buff bar: buff `80005`
  (`sl`) always opens PK; `80002`/`80003` (`ol`/`al`) open it only when the attacker is in a guild.
  The client passes `ku(...)` as `bu`'s `flag`, so a flag carrier is attackable even on a safe map.
- **`canHitPlayer = pkExempt(target) || (mu(mode,target) && blockReason(target)==='')`** (main.js). So a
  `pkExempt` target is hit regardless of mode, map or level.
- **Level-30 protection** — PK guide text: players below level 30 are protected in the open world.
- **Hate** (`Au`): the victim's hate towards the killer +1, the killer's towards the victim −1. `hate>0`
  = "Bạn bị X đánh bại N lần" (they beat you → you may Báo thù); `hate<0` = "Hiện tại đã đánh bại X".

### pkExempt targets (`main.js al2.pkExempt`)

`pkExempt(target)` is true when, in client terms:
- there is an active cisha (Ám sát) task whose `target` is this player (`cishaIsMyTarget`), or
- the player's id is in the pursue set (`al7.has(id)` — the "Truy kích" list filled by Báo thù), or
- (server-added) the player is your current Tỷ võ opponent.

`pvp.cjs exemptKind(ws, id)` returns `'duel' | 'cisha' | 'revenge' | ''`; `reason()` returns `''`
for any of them, so the hit lands regardless of mode/map/level, and the kill's death-notice mode
follows (`duel`→3, `cisha`→1).

## What `server/src/gameplay/pvp.cjs` implements

- **Modes, enemy list, hate, hits** — as before; damage = skill damage − 20% of the victim's defence
  (local), at least 1; the 10 s PK window blocking recovery potions/town scrolls (local).
- **Báo thù (Avenge, C 1947)** — `avenge(ws, targetId)`: only a killer you hold hate towards
  (`pkEnemies[id] > 0`) may be pursued; the id goes into `role.pkPursue`, making them pkExempt.
  Killing a pursued enemy fires "BÁO THÙ THÀNH CÔNG! … (lần báo thù thứ N)", clears the pursue entry,
  bumps `role.pkAvenged`, and grants `pk-rules.json revengeReward` (LOCAL — the client's reward table
  is on the cross-server Thích Khách backend). The C1945 Reward claim is accepted and swallowed, since
  the reward is granted on the kill.
- **Ám sát targeting (cisha)** — `setCisha(role, targetId, ms)` assigns an assassination target
  (`role.cishaTarget = {id, until}`), making them pkExempt; a kill fires death-notice mode 1 and the
  `cishaReward` (LOCAL). **Skipped:** the full Thích Khách Mật Lệnh contract flow — Order/Clue/Bank/
  Exchange/State/Marks (`Ht` 0x798–0x79e, `Ut` 0x7aa–0x7af), scattered-silver currency and clue search
  — is a cross-server task system that the client itself drops without a task/NPC backend
  ("chưa có hệ nhiệm vụ (features/npc): bỏ qua nhiệm vụ Thích Khách"); this local server does not host it.
- **Guild-flag buff** — on a `permitPvp === false` map the victim's active buff 80005 (always) or
  80002/80003 (attacker in a guild) opens PK, matching `ku`/`bu`. The buff ids are decoded; no item in
  this build's captured data grants them, so a buff is applied through the normal effect pipeline
  (effect id 80002/80003/80005) rather than by a dedicated item.
- **Locked PK mode (S810 locked)** — a **hard-locked hub** (`pk-rules.json hardLockedScenes`, LOCAL:
  the respawn town 20002 and the mall 20230) fixes the mode to Hòa bình: S810 reports `locked=1`, C800
  is refused, and a guild flag never opens PK there. `pvp.tick(ws)` re-sends S810 when the mode or the
  locked flag changes (entering/leaving such a hub, or an arena match). The arena keeps locking the
  mode to Tổ đội via `arena.pkLocked` as before.
- **Poison DoT on players (bug fix)** — `dot(entity, e, elapsed)` applies a damage-over-time effect
  (poison 53012, `perSecond` = % max HP) to a player victim through the normal PK hit broadcast
  (S109/S110/S111) and death path. The effect pipeline's `onPulse` only hurt monster actors before; it
  now routes a player entity here. The tick only lands while the source may still hit the victim (PvP
  rules, auto-attack state ignored), so poison cannot kill someone who has reached a safe map.
- **Arena/duel level bypass (bug fix)** — `clearProtect(ws, victim)` drops the under-level-30
  protection only when both fighters are in the same arena match or duel (`arenaMatch`/`duelMatch`),
  so two level-20–29 players admitted to the arena can fight; the open world keeps the protection. The
  client's own world data corroborates this: the PvP/battleground scenes (arena 20215, Thập Tự Trận
  20222, …) carry `clearPkProtect: true` in `resolved-data/volamcm/scenes.json`.

## Tỷ võ — the 1v1 consent duel (`server/src/gameplay/duel.cjs`)

Build `7c1bebf98598` has **no 1v1 duel-invite packet**. Its only `tyvo` protocol is the cross-server
**Đại Hội Tỷ Võ** tournament (`C.TyvoSignup/Enter/Leave/Rules`, `S.TyvoHud/Rules`, `tyvo-rules`), a
scheduled activity on a cross-server backend this local server does not host — **skipped**. What the
client *can* drive is the PK pipeline: mutually pkExempt players hitting each other, and the mode-3
death notice whose revive-in-place is the Tỷ võ variant ("Ở trường đấu Đại Hội Tỷ Võ, dùng Thiên Sơn
Tuyết Liên để hồi sinh tại chỗ"). So the duel is server-driven:

- `invite(ws, targetId)` / `respond(ws, accept)` — mutual consent (same area, both alive, neither
  already dueling). On consent both players become mutually pkExempt (`isOpp`).
- **Bounded** to the scene it started in: a fighter who leaves the scene/place, or logs out, forfeits.
- **Timer** (`pk-rules.json duel.matchMs`): when it elapses, the higher HP% wins, ties draw.
- **No real death**: a fallen duelist gets the mode-3 death notice (death.cjs, `stay()` includes a
  duel), then is revived in place for free; both fighters are topped up when the duel resolves.

Local numbers (buffs' server effects, hard-locked hubs, rewards, duel timings) live in
`server/data/pk-rules.json`, each marked.
