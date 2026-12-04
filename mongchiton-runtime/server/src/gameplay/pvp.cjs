// Player versus player, following the original client's pk module (decoded main.js `a97({name:'pk'})`) and
// its rule table in chunk-RULH24N7.js (`fu` modes, `mu` who a mode may hit, `bu` the no-PK map check).
//   C800 (0x320) u8 mode               0 Hòa bình, 1 Tổ đội, 2 Bang hội, 3 Toàn thể
//   S810 (0x32a) u8 mode, u8 locked     locked = 1 shows "Bản đồ này cố định chế độ PK, không đổi được"
//   S811 (0x32b) u8 kind, u32 id, str name   kind 1 "Bạn tấn công [name]", 2 "Bạn bị [name] tấn công"
//   S812 (0x32c) u32 id                 attack refused: the client drops auto-attack and its target lock
//   C802 (0x322) empty                  ask the enemy (Thù) list   -> S816 (0x330) u8 n, n × enemy
//   C803 (0x323) u32 id                 delete an enemy            -> S818 (0x332) u32 id
//   C804 (0x324) u8 mode, u32 token, u16 offset, u8 count, str query   (paged list, chunk-UJGHBMCD.js `Gt`)
//                                       -> S805 (0x325) u32 token, u8 flags, str query, u16 total, u16 offset,
//                                          u8 n, n × enemy (`Ht`)
//   S817 (0x331) enemy                  one row changed
//   enemy (`Gx`) = u32 id, str name, i32 hate, u16 level, u8 online
// Rules read out of the client: only the attacker's mode matters (peace can still be hit), Tổ đội spares the
// team, Bang hội spares the guild, a scene with permitPvp === false forbids PK ("Bản đồ này cấm PK"), and
// players below level 30 are protected (PK guide text). Hate: the victim's hate towards the killer +1, the
// killer's towards the victim −1 (client tooltip `Au`). Death and revive go through death.cjs unchanged.
// Local, not from a captured table: damage = skill damage − 20% of the victim's defence (the same defence
// factor monsters use), at least 1; the 10 s PK window that blocks recovery potions and town scrolls.
const MODES = [
  "[Hòa bình] Bạn không thể PK với bất kỳ ai.",
  "[Tổ đội] Bạn không thể PK với người cùng nhóm.",
  "[Bang hội] Bạn không thể PK với người cùng bang.",
  "[Toàn thể] Bạn có thể PK với tất cả người chơi khác.",
];
const NO_PK_MAP = "Bản đồ này cấm PK", PROTECTED = "Người dưới cấp 30 được bảo vệ, không thể PK.";
const AUTO_ON = "Đang Tự Đánh, không thể PK người chơi";
const PROTECT_LEVEL = 30, WINDOW_MS = 10000, PAGE_MAX = 64;

module.exports = function pvp({ send, clients, world, scenes, roles, save, notice, members = () => [],
  hp, maxHp, def, flying = () => false, died, refresh, now = Date.now, locked = () => false }) {
  const role = id => roles().find(r => r.id === id);
  const guildOf = id => roles().map(r => r.guildData).filter(Boolean).find(g => g.members.some(m => m.id === id))?.id || 0;
  const online = id => [...clients].find(p => p.ready && p.role?.id === id);
  const mode = r => (r.pkMode >= 0 && r.pkMode <= 3 ? r.pkMode : 0);
  const engaged = new Map();

  // `locked(ws)`: an activity (the arena) has fixed the mode; the client then refuses to change it.
  function sendMode(ws) { send(ws, 0x32a, w => w.u8(mode(ws.role)).u8(locked(ws) ? 1 : 0)); }
  function enemy(w, id, hate) { const r = role(id); w.u32(id).str(r?.name || "").i32(hate).u16(r?.level || 0).u8(online(id) ? 1 : 0); }
  function enemies(r) { r.pkEnemies ||= {}; return Object.entries(r.pkEnemies).map(([id, hate]) => [+id, hate]).filter(([id]) => role(id)); }

  // '' when `ws` may hit `victim` now, otherwise the reason shown to the attacker.
  function reason(ws, victim) {
    const a = ws.role, v = victim?.role;
    if (!v || victim === ws || !victim.ready || !victim.entity || v.scene !== a.scene || (victim.entity.place ?? v.scene) !== (ws.entity?.place ?? a.scene) || hp(v) <= 0) return "Mục tiêu không hợp lệ.";
    if (scenes.get(a.scene)?.permitPvp === false) return NO_PK_MAP;
    const m = mode(a);
    if (m === 0) return MODES[0];
    if (m === 1 && members(a.id).includes(v.id)) return MODES[1];
    if (m === 2 && guildOf(a.id) && guildOf(a.id) === guildOf(v.id)) return MODES[2];
    if (v.level < PROTECT_LEVEL) return PROTECTED;
    // Server auto-combat only hunts monsters; the client says the same while its own auto is on (main.js `x9`).
    if (ws.auto && !ws.auto.paused) return AUTO_ON;
    return "";
  }
  // A player as a combat target, shaped like a monster actor for selectTargets and the cast loop.
  function target(peer) {
    const r = peer.role;
    return { id: r.id, x: r.x, y: r.y, hp: hp(r), maxHp: maxHp(r), entity: peer.entity, player: peer };
  }
  function victim(ws, id) {
    if (!id || id === ws.role.id) return undefined;
    const peer = online(id);
    return peer && peer.entity && peer.role.scene === ws.role.scene && (peer.entity.place ?? peer.role.scene) === (ws.entity?.place ?? ws.role.scene) ? target(peer) : undefined;
  }
  // Players an area skill may also catch: visible to the caster and allowed by the caster's mode and the map.
  function candidates(ws) {
    if (!ws.entity) return [];
    return world.observers(ws.entity).filter(p => p !== ws && p.role && !reason(ws, p)
      && (!ws.entity.visible || ws.entity.visible.has(p.entity))).map(target);
  }
  function refuse(ws, peer, text) {
    send(ws, 0x32c, w => w.u32(peer?.role?.id || 0));
    if (text) notice(ws, text);
  }
  function engage(ws, peer) {
    const t = now(), key = ws.role.id + ":" + peer.role.id;
    ws.role.combat.pvpUntil = peer.role.combat.pvpUntil = t + WINDOW_MS;
    ws.role.combat.inCombatUntil = peer.role.combat.inCombatUntil = t + WINDOW_MS;
    if ((engaged.get(key) || 0) > t) { engaged.set(key, t + WINDOW_MS); return; }
    engaged.set(key, t + WINDOW_MS);
    send(ws, 0x32b, w => w.u8(1).u32(peer.role.id).str(peer.role.name));
    send(peer, 0x32b, w => w.u8(2).u32(ws.role.id).str(ws.role.name));
  }
  function hate(r, id, delta) {
    r.pkEnemies ||= {};
    const value = (r.pkEnemies[id] || 0) + delta;
    r.pkEnemies[id] = value;
    const peer = online(r.id);
    if (peer) send(peer, 0x331, w => enemy(w, id, value));
  }
  // Applies one hit of `raw` skill damage; returns the HP actually removed.
  function hit(ws, peer, raw, skill) {
    const v = peer.role;
    if (flying(peer) || hp(v) <= 0) return 0;
    engage(ws, peer);
    const damage = Math.max(1, Math.floor(raw - def(v) * 0.2)), before = hp(v), left = Math.max(0, before - damage);
    v.combat.hp = left;
    const viewers = new Set(world.observers(peer.entity));
    viewers.add(ws); viewers.add(peer);
    for (const p of viewers) {
      send(p, 109, w => w.u32(ws.role.id).u32(v.id).i32(left).i32(damage).u8(0).i32(skill));
      send(p, 110, w => w.u32(v.id).i32(left).i32(maxHp(v)));
      if (left === 0) send(p, 111, w => w.u32(v.id).u32(ws.role.id));
    }
    if (left === 0) {
      hate(v, ws.role.id, 1);
      hate(ws.role, v.id, -1);
      died(peer, { id: ws.role.id, name: ws.role.name });
    }
    refresh(peer);
    save();
    return before - left;
  }
  function read(b) {
    let p = 0;
    const take = n => { if (p + n > b.length) throw Error("pk length"); const at = p; p += n; return at; };
    return { u8: () => b[take(1)], u16: () => b.readUInt16BE(take(2)), u32: () => b.readUInt32BE(take(4)),
      str: () => { const n = b.readUInt16BE(take(2)), at = take(n); return b.toString("utf8", at, at + n); },
      end: () => { if (p !== b.length) throw Error("pk length"); } };
  }
  function handle(ws, id, b) {
    if (![0x320, 0x322, 0x323, 0x324].includes(id)) return false;
    if (!ws.ready) return true;
    const r = ws.role, q = read(b);
    if (id === 0x320) {
      const m = q.u8(); q.end();
      if (m <= 3 && m !== mode(r) && !locked(ws)) { r.pkMode = m; save(); }
      sendMode(ws);
    } else if (id === 0x322) {
      q.end();
      const rows = enemies(r).slice(0, 255);
      send(ws, 0x330, w => { w.u8(rows.length); for (const [eid, h] of rows) enemy(w, eid, h); });
    } else if (id === 0x323) {
      const eid = q.u32(); q.end();
      if (r.pkEnemies && eid in r.pkEnemies) { delete r.pkEnemies[eid]; save(); }
      send(ws, 0x332, w => w.u32(eid));
    } else {
      q.u8(); // request kind (refresh / fill a page): both get the same answer
      const token = q.u32(), offset = q.u16(), count = q.u8(), query = q.str(); q.end();
      const all = enemies(r).filter(([eid]) => role(eid).name.includes(query));
      const rows = all.slice(offset, offset + Math.min(count, PAGE_MAX));
      send(ws, 0x325, w => { w.u32(token || 1).u8(0).str(query).u16(all.length).u16(offset).u8(rows.length); for (const [eid, h] of rows) enemy(w, eid, h); });
    }
    return true;
  }
  return { handle, login: sendMode, mode, reason, victim, candidates, refuse, hit,
    vitals: r => [hp(r), maxHp(r)], PROTECT_LEVEL, MODES, NO_PK_MAP };
};
