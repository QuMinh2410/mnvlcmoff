# Dead-actor packet policy (chính sách gói tin khi nhân vật đã chết)

## What this is

A server-side safety layer. **Nothing new is decoded** — this is a central rule that, while a player is
dead (`hp <= 0`), only read-only / panel / chat / handshake packets and the revive + death packets are
allowed; gameplay **mutations** are rejected with a Vietnamese notice. Previously each handler decided for
itself (app.cjs repositions a dead walker at packet 3/10061/10051; `gameplay.cjs` line ~565 silently
no-ops a dead `[6,200,819,351,1120]`). This module states the rule in one place, additively.

Module: `server/src/gameplay/dead-policy.cjs`. Wired in `app.cjs` as an early check in the dispatch chain,
**after** `titles.handle` / `ranking` (so ranking + title reads still work while dead) and **before**
`gameplay.handle`:

```js
if (gameplay.death.dead(ws) && deadPolicy.blocks(id)) { deadPolicy.reject(ws, id); continue; }
```

## Allowed while dead (NOT blocked)

Everything that is not a mutation, including the packets a real client still sends from the death/revive
UI (`death.cjs`: S813 death notice `0x32d`, C801 choice `0x321` = revive-here / "Về thành"):

- `1` hello, `2` scene ready, `4` chat, `10002` ping ack
- `801` (0x321) revive / return to town — reaches `gameplay.handle` → `death.handle`, untouched
- ranking reads `500`-`507`, titles — handled before this check
- every panel OPEN / query / close (shop/item/task/stat/friend/team …)

## Blocked while dead (gameplay mutations, by decoded opcode)

| id | packet |
|----|--------|
| 3 | stop (also repositioned earlier in app.cjs when dead) |
| 10061 | walk (ditto) |
| 10051 | portal (ditto) |
| 6 | normal attack |
| 200 | cast skill |
| 819 | jump |
| 351 | ride / summon mount |
| 2080 | mount skill cast |
| 1120 | auto-battle toggle |

A dead player's real client sends none of these (it stops combat/movement on death), so rejecting them
breaks no legitimate flow. Movement (3/10061/10051) is already caught by the existing early dead-reposition
in `app.cjs`, so for those the central check is a documented backstop rather than the first line.

## Notice

Rejected mutations answer with S112 `u8(1).str("Nhân vật đã tử vong, hãy hồi sinh trước khi hành động.")`.
The notice is throttled to once per 1500 ms per socket (LOCAL), so a client that queued several
casts/steps around the instant of death is not spammed with identical lines.

## Not changed

`death.cjs` (the revive flow, S813/C801/S115), the auto-town countdown, and every per-handler validation
are untouched. A live player never reaches the check (`death.dead(ws)` is false).
