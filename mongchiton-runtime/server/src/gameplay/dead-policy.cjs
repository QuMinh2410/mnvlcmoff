// Central dead-actor packet policy (server-side safety layer; nothing new decoded).
//
// Today each handler decides for itself whether a dead player may act (app.cjs repositions a dead
// walker, gameplay.cjs no-ops a dead attacker). This module is the ONE place that states the rule:
// while ws.role is dead (hp <= 0) a player may only use read-only / panel / chat / handshake packets
// and the revive + death packets; gameplay MUTATIONS are rejected with a Vietnamese notice, so a
// modified client cannot act on the world from the grave. It is additive — wired as an early check in
// the app.cjs dispatch chain, BEFORE gameplay.handle — and never touches a live player.
//
// Allowed while dead (NOT in the block list, so they pass unchanged):
//   1 hello, 2 scene ready, 4 chat, 10002 ping ack; 801 (0x321) revive / "Về thành" (death.cjs);
//   ranking reads 500-507 and titles (handled before this check); every panel OPEN / query / close.
//   These are exactly what the real client can still send from the death/revive UI (death.cjs decodes
//   S813 death notice + C801 choice; the UI offers only "hồi sinh tại chỗ" / "Về thành").
//
// Blocked while dead — gameplay mutations, by DECODED opcode:
//   3 stop, 10061 walk, 10051 portal      (movement; app.cjs already repositions these when dead)
//   6 normal attack, 200 cast skill       (combat)
//   819 jump                              (movement)
//   351 ride/summon mount, 2080 mount skill cast (mount)
//   1120 auto-battle toggle               (auto)
// A dead player legitimately NEVER sends any of these (the client stops combat/movement on death),
// so rejecting them breaks no real flow.
const MUTATIONS = new Set([3, 6, 200, 351, 819, 1120, 2080, 10051, 10061]);
const DEAD_NOTICE = "Nhân vật đã tử vong, hãy hồi sinh trước khi hành động.";

module.exports = ({ send, now = () => Date.now(), throttleMs = 1500 } = {}) => {
  function blocks(id) {
    return MUTATIONS.has(id);
  }
  // A predicted-flight client can queue several casts/steps around the instant of death; throttle the
  // notice so one death does not spam the player with a burst of identical lines.
  function reject(ws, id) {
    const t = now();
    if (!ws.deadNoticeAt || t - ws.deadNoticeAt >= throttleMs) {
      ws.deadNoticeAt = t;
      send(ws, 112, (w) => w.u8(1).str(DEAD_NOTICE));
    }
  }
  return { blocks, reject, MUTATIONS, DEAD_NOTICE };
};
