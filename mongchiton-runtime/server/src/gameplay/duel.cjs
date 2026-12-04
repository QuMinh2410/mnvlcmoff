// Tỷ võ — a 1v1 consent duel (decoded from the client's PK layer, death-notice mode 3 = `tyvo`).
//
// Build 7c1bebf98598 has no dedicated 1v1 duel-invite packet: the only `tyvo` protocol it carries is
// the cross-server Đại Hội Tỷ Võ tournament (C.TyvoSignup/Enter/Leave/Rules, S.TyvoHud/Rules — a
// scheduled activity on a cross-server backend this local server does not host). What the client CAN
// drive for a duel is the PK pipeline itself: two players who are mutually `pkExempt` may hit each
// other regardless of mode/map/level, and a death sends the mode-3 death notice (death.cjs), whose
// "Về thành" button and revive-in-place are the Tỷ Võ variant. So the duel below is server-driven
// (invite/accept through this API), and everything the client sees — the hits, the mode-3 death and
// the revive-in-place — is real client protocol. Local numbers live in server/data/pk-rules.json.
const CFG = require("../../data/pk-rules.json").duel;

module.exports = function duel({ send, clients, world, save, notice, now = Date.now,
  hp, maxHp, restore, revive, placeKey, options = {} }) {
  const cfg = { ...CFG, ...options };
  const online = id => [...clients].find(p => p.ready && p.role?.id === id);
  const invites = new Map();   // targetId -> { from: ws, until }
  const matches = [];          // { a, b, scene, placeA, placeB, until }
  let stepped = 0;             // tick() is called per client; only sweep a few times a second

  const inDuel = ws => !!(ws && ws.role && ws.duel);
  const isOpp = (ws, id) => inDuel(ws) && ws.duel.oppId === id;
  const matchOf = ws => matches.find(m => m.a === ws || m.b === ws);
  const other = (m, ws) => (m.a === ws ? m.b : m.a);

  function why(ws, target) {
    if (!ws.ready || !ws.role || hp(ws.role) <= 0) return "Bạn chưa sẵn sàng tỷ võ.";
    if (!target || !target.ready || !target.role) return "Đối thủ không trực tuyến.";
    if (target === ws) return "Không thể tỷ võ với chính mình.";
    if (hp(target.role) <= 0) return "Đối thủ đã gục ngã.";
    if (inDuel(ws) || inDuel(target)) return "Một trong hai người đang tỷ võ.";
    if (target.role.scene !== ws.role.scene || placeKey(target) !== placeKey(ws))
      return "Phải ở cùng khu vực mới tỷ võ được.";
    return "";
  }

  // Send an invite to `targetId`. Returns the block reason, or '' when the invite went out.
  function invite(ws, targetId) {
    const target = online(targetId);
    const bad = why(ws, target);
    if (bad) { notice(ws, bad); return bad; }
    invites.set(targetId, { from: ws, until: now() + cfg.inviteMs });
    notice(ws, `Đã gửi lời mời tỷ võ tới ${target.role.name}.`);
    notice(target, `${ws.role.name} mời bạn tỷ võ. Chấp nhận để giao đấu (không mất mạng thật).`);
    return "";
  }

  // The invited player answers. Returns true when a duel actually started.
  function respond(ws, accept) {
    const inv = invites.get(ws.role?.id);
    if (!inv) return false;
    invites.delete(ws.role.id);
    const from = inv.from;
    if (!accept || inv.until <= now()) { if (from && online(from.role?.id)) notice(from, `${ws.role.name} từ chối tỷ võ.`); return false; }
    const bad = why(from, ws);
    if (bad) { notice(ws, bad); if (online(from.role?.id)) notice(from, bad); return false; }
    start(from, ws);
    return true;
  }

  function start(a, b) {
    const m = { a, b, scene: a.role.scene, placeA: placeKey(a), placeB: placeKey(b), until: now() + cfg.matchMs };
    matches.push(m);
    a.duel = { oppId: b.role.id, startedAt: now() };
    b.duel = { oppId: a.role.id, startedAt: now() };
    a.role.combat.inCombatUntil = b.role.combat.inCombatUntil = now() + cfg.matchMs;
    for (const ws of [a, b]) notice(ws, "Tỷ võ bắt đầu! Hạ đối thủ hoặc còn nhiều máu hơn khi hết giờ.");
    save();
  }

  // Finish a match, naming `winner` (a ws, or null for a draw), and stand both fighters back up.
  function finish(m, winner) {
    const i = matches.indexOf(m);
    if (i >= 0) matches.splice(i, 1);
    for (const ws of [m.a, m.b]) {
      if (!ws.duel || ws.duel.oppId !== other(m, ws).role.id) continue;
      delete ws.duel;
      if (!online(ws.role.id)) continue;
      if (hp(ws.role) <= 0) revive(ws);     // mode-3 death prompt is standing: revive in place, no town, no cost
      else restore(ws);                     // a friendly spar: top both back up afterwards
      delete ws.role.combat.pvpUntil;
      delete ws.role.combat.inCombatUntil;
      const text = winner === null ? "Tỷ võ hoà." : winner === ws ? "Bạn thắng trận tỷ võ!" : "Bạn thua trận tỷ võ.";
      notice(ws, text);
    }
    save();
  }

  // pvp.cjs calls this from its death path when a duel opponent falls.
  function onDeath(victimPeer) {
    const m = matchOf(victimPeer);
    if (!m) return;
    finish(m, other(m, victimPeer));
  }

  // Dropped because a fighter left the bounded area or logged out: the one who stayed wins.
  function forfeit(ws) {
    const m = matchOf(ws);
    if (!m) return;
    const opp = other(m, ws);
    if (online(ws.role?.id)) notice(ws, "Bạn rời khu vực tỷ võ, xử thua.");
    finish(m, online(opp.role?.id) && hp(opp.role) > 0 ? opp : null);
  }

  function tick() {
    const t = now();
    if (t - stepped < 250) return;
    stepped = t;
    for (const [id, inv] of [...invites]) if (inv.until <= t || !online(id)) invites.delete(id);
    for (const m of [...matches]) {
      // A fighter who logs out or leaves the scene/place forfeits.
      for (const ws of [m.a, m.b]) {
        if (!online(ws.role?.id) || ws.role.scene !== m.scene || placeKey(ws) !== (ws === m.a ? m.placeA : m.placeB)) { forfeit(ws); break; }
      }
      if (!matches.includes(m)) continue;
      if (m.until <= t) {
        const ra = hp(m.a.role) / Math.max(1, maxHp(m.a.role)), rb = hp(m.b.role) / Math.max(1, maxHp(m.b.role));
        finish(m, Math.abs(ra - rb) < 1e-6 ? null : ra > rb ? m.a : m.b);
      }
    }
  }

  function logout(ws) { invites.delete(ws.role?.id); if (matchOf(ws)) forfeit(ws); }

  return { invite, respond, tick, logout, onDeath, inDuel, isOpp,
    inMatch: (ws, peer) => { const m = matchOf(ws); return !!m && (m.a === peer || m.b === peer); } };
};
