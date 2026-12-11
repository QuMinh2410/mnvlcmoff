// World Boss (Boss Thế Giới) lifecycle, damage ranking, AOE/enrage AI, and scheduled/manual spawning.
// Boss roster, lairs and schedule strings come from activity.cjs (resolved-data/world.json & volamcm/).
// Respawn duration, AOE/enrage multipliers and ranking rewards are LOCAL rules in data/world-boss-rules.json.
const RULES = require('../../data/world-boss-rules.json');

const distance = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

module.exports = function createWorldBoss({
  send,
  clients,
  world,
  effects,
  activity,
  dummies,
  ensureScene = () => {},
  grant = () => {},
  reward = () => 0,
  stats = () => ({ hp: 1000, mp: 500 }),
  refresh = () => {},
  hurt = () => {},
  save = () => {},
  onSpawn = () => {},
  onKilledNotify = () => {},
  now = Date.now,
  rules = RULES,
}) {
  const rows = activity?.rows || [];
  const byCfgScene = new Map(rows.map((r) => [`${r.id}:${r.sceneId}`, r]));
  const byId = new Map(rows.map((r) => [r.id, r]));

  // Per-boss runtime state keyed by boss cfgId.
  const state = new Map();
  for (const r of rows) {
    state.set(r.id, {
      row: r,
      damage: new Map(), // roleId -> { id, name, dmg, isBot }
      respawnAt: 0,
      lastScheduleKey: '',
      lastKiller: null,
      lastKilledAt: 0,
    });
  }

  function rowOf(d) {
    if (!d || !d.cfgId) return null;
    const scene = d.entity?.scene ?? d.sceneId;
    return byCfgScene.get(`${d.cfgId}:${scene}`) || null;
  }

  function isWorldBoss(d) {
    return !!rowOf(d);
  }

  function applyToughness(d) {
    if (!isWorldBoss(d) || d._toughnessApplied) return false;
    const t = rules.toughness || RULES.toughness || {};
    const hpMult = Number(t.hpMult) > 0 ? Number(t.hpMult) : 1;
    const minHp = Number(t.minHp) > 0 ? Number(t.minHp) : 0;
    const maxHpCap = Number(t.maxHpCap) > 0 ? Number(t.maxHpCap) : 2000000000;
    const scaled = Math.min(maxHpCap, Math.max(minHp, Math.floor((d.maxHp || 0) * hpMult)));
    if (scaled > 0) {
      d.maxHp = scaled;
      d.hp = scaled;
    }
    d._toughnessApplied = true;
    return true;
  }

  function mitigateDamage(d, rawDamage) {
    if (!isWorldBoss(d) || rawDamage <= 0) return rawDamage;
    const t = rules.toughness || RULES.toughness;
    if (!t) return rawDamage;
    const enraged = !!d.bossState?.enraged;
    const dr = Math.min(0.95, Math.max(0, Number(enraged ? t.enrageDamageReduction : t.damageReduction) || 0));
    let dmg = Math.max(1, Math.floor(rawDamage * (1 - dr)));
    const capPct = Number(enraged ? t.enrageMaxHitPct : t.maxHitPct) || 0;
    if (capPct > 0 && d.maxHp > 0) {
      const cap = Math.max(1, Math.floor(d.maxHp * capPct));
      if (dmg > cap) dmg = cap;
    }
    return dmg;
  }

  function broadcastAll(text) {
    for (const peer of clients) {
      if (!peer.ready || peer.isBot) continue;
      send(peer, 112, (w) => w.u8(1).str(text));
      send(peer, 108, (w) => w.u8(rules.announceChannel ?? 1).u32(0).str('Hệ Thống').str(text));
    }
  }

  function findActor(row) {
    const actors = dummies?.get(row.sceneId);
    if (!actors) return null;
    for (const d of actors.values()) {
      if (d.cfgId === row.id) return d;
    }
    return null;
  }

  function recordDamage(d, attackerId, attackerName, amount, isBot = false) {
    const row = rowOf(d);
    if (!row || !attackerId || amount <= 0) return false;
    const st = state.get(row.id);
    const prev = st.damage.get(attackerId) || { id: attackerId, name: attackerName || `#${attackerId}`, dmg: 0, isBot };
    prev.dmg += amount;
    if (attackerName) prev.name = attackerName;
    prev.isBot = !!isBot;
    st.damage.set(attackerId, prev);
    return true;
  }

  function rankingOf(bossId, limit = 10) {
    const st = state.get(bossId);
    if (!st) return [];
    return [...st.damage.values()]
      .sort((a, b) => b.dmg - a.dmg)
      .slice(0, limit);
  }

  function rewardTier(rank) {
    if (rank === 1) return rules.rewards.top1;
    if (rank <= 3) return rules.rewards.top2_3;
    if (rank <= 10) return rules.rewards.top4_10;
    return rules.rewards.participant;
  }

  function givePackage(ws, pkg, label) {
    if (!ws || ws.isBot || !ws.role || !pkg) return;
    const r = ws.role;
    const levels = reward(r, pkg.exp || 0, pkg.copper || 0);
    if (levels) {
      r.combat.hp = stats(r).hp;
      r.combat.mp = stats(r).mp;
    }
    if (pkg.zhenqi && r.zhenqi) {
      r.zhenqi.now = Math.min(r.zhenqi.max || 999999, (r.zhenqi.now || 0) + pkg.zhenqi);
    }
    for (const it of pkg.items || []) grant(r, it.id, it.count);
    refresh(ws);
    send(ws, 112, (w) => w.u8(1).str(label));
  }

  function onKilled(d, killerId, killerName) {
    const row = rowOf(d);
    if (!row) return null;
    const st = state.get(row.id);
    const ranked = [...st.damage.values()].sort((a, b) => b.dmg - a.dmg);
    const killerPeer = [...clients].find((p) => p.ready && p.role?.id === killerId);
    const kName = killerName || killerPeer?.role?.name || st.damage.get(killerId)?.name || 'Vô Danh';

    st.lastKiller = { id: killerId || 0, name: kName };
    st.lastKilledAt = now();
    st.respawnAt = now() + (row.respawnSeconds || rules.respawnSeconds || 1800) * 1000;

    // Distribute rewards to online human players in the damage table.
    let changed = false;
    ranked.forEach((entry, idx) => {
      const peer = [...clients].find((p) => p.ready && !p.isBot && p.role?.id === entry.id);
      if (!peer) return;
      const rank = idx + 1;
      const pkg = rewardTier(rank);
      givePackage(
        peer,
        pkg,
        `Thưởng Boss Thế Giới [${row.name}] (Hạng ${rank} sát thương): +${pkg.exp || 0} EXP, +${pkg.copper || 0} đồng!`,
      );
      changed = true;
    });
    if (killerPeer && !killerPeer.isBot && rules.rewards?.lastHitBonus) {
      givePackage(
        killerPeer,
        rules.rewards.lastHitBonus,
        `Thưởng kết liễu Boss Thế Giới [${row.name}]: +${rules.rewards.lastHitBonus.copper || 0} đồng!`,
      );
      changed = true;
    }
    if (changed) save();

    const topText = ranked
      .slice(0, 3)
      .map((e, i) => `#${i + 1} ${e.name} (${e.dmg.toLocaleString('en-US')})`)
      .join(', ');
    broadcastAll(
      `Boss Thế Giới [${row.name}] tại ${row.map} đã bị [${kName}] tiêu diệt!` +
        (topText ? ` Top sát thương: ${topText}.` : ''),
    );

    st.damage.clear();
    if (d.bossState) d.bossState.enraged = false;
    onKilledNotify(row, { id: killerId, name: kName }, ranked);
    return { handled: true, row, killer: st.lastKiller, top: ranked, respawnAt: st.respawnAt };
  }

  function spawnBoss(bossId, reason = 'scheduled') {
    const row = byId.get(bossId);
    if (!row) return { ok: false, error: 'Không tìm thấy Boss Thế Giới #' + bossId };
    ensureScene(row.sceneId);
    const d = findActor(row);
    if (!d) return { ok: false, error: 'Bản đồ ' + row.map + ' chưa có điểm xuất hiện của Boss này.' };

    const st = state.get(row.id);
    st.damage.clear();
    st.respawnAt = 0;

    if (d.entity) world.remove(d.entity);
    applyToughness(d);
    d.hp = d.maxHp;
    d.respawning = false;
    d.ai = null;
    d.bossState = { enraged: false, nextAoeAt: 0 };
    d.x = d.spawnX;
    d.y = d.spawnY;
    if (d.entity) {
      d.entity.x = d.x;
      d.entity.y = d.y;
      world.add(d.entity);
    }

    const prefix = reason === 'admin' ? '[Quản trị] ' : '';
    broadcastAll(`${prefix}Boss Thế Giới [${row.name}] đã xuất hiện tại ${row.map} (${row.x}, ${row.y})! Hãy mau tới tranh đoạt!`);
    onSpawn(row, d);
    return { ok: true, row };
  }

  function spawnAll(reason = 'admin') {
    const spawned = [];
    for (const row of rows) {
      const d = findActor(row);
      if (!d || d.respawning || d.hp <= 0) {
        const res = spawnBoss(row.id, reason);
        if (res.ok) spawned.push(row.id);
      }
    }
    return spawned;
  }

  // Enhanced AI hook called from monster-ai.cjs when `d` is a live World Boss with targets.
  function tickBossAI(d, players, ts = now()) {
    const row = rowOf(d);
    if (!row || !players.length) return false;
    d.bossState ||= { enraged: false, nextAoeAt: 0 };

    // Enrage trigger at <= enrageHpPct
    const hpPct = (d.hp / Math.max(1, d.maxHp)) * 100;
    if (!d.bossState.enraged && hpPct <= (rules.enrageHpPct ?? 30)) {
      d.bossState.enraged = true;
      for (const peer of world.observers(d.entity)) {
        if (!peer.isBot) send(peer, 112, (w) => w.u8(1).str(`Boss [${row.name}] nổi giận cuồng nộ! Sức mạnh và hộ giáp tăng mạnh!`));
      }
    }

    // Periodic AOE slam hitting all alive players within range
    const aoe = rules.aoeSkill;
    if (aoe && ts >= d.bossState.nextAoeAt) {
      const targets = players.filter((p) => distance(d, p) <= (aoe.range || 5));
      if (targets.length) {
        const cdMult = d.bossState.enraged ? (rules.enrageCooldownMult || 0.75) : 1;
        d.bossState.nextAoeAt = ts + Math.floor((aoe.cooldownMs || 8000) * cdMult);
        for (const ws of world.observers(d.entity)) {
          if (ws.isBot) continue;
          send(ws, 214, (w) => {
            w.u32(d.id).i32(aoe.skillId || 50000).u8(targets.length);
            for (const t of targets) w.u32(t.id);
            w.u16(250);
          });
        }
        const dmgMult = (aoe.damageMult || 1.25) * (d.bossState.enraged ? (rules.enrageDamageMult || 1.35) : 1);
        for (const t of targets) {
          hurt(t.peer, d, dmgMult);
          if (aoe.debuffId && effects) {
            effects.apply(t, { id: aoe.debuffId, until: ts + (aoe.debuffMs || 3000), sourceId: d.id });
          }
        }
        return true;
      }
    }
    return false;
  }

  function tick(ts = now()) {
    const dt = new Date(ts);
    const hhmm = `${dt.getHours()}:${String(dt.getMinutes()).padStart(2, '0')}`;
    const dayKey = `${dt.getFullYear()}-${dt.getMonth() + 1}-${dt.getDate()}-${hhmm}`;

    for (const [bossId, st] of state.entries()) {
      // 1. Timer-based respawn after death
      if (st.respawnAt > 0 && ts >= st.respawnAt) {
        spawnBoss(bossId, 'respawn');
        continue;
      }
      // 2. Fixed clock schedule from world.json (e.g. 8:30, 12:30, 17:30, 23:30)
      if (st.row.times.includes(hhmm) && st.lastScheduleKey !== dayKey) {
        st.lastScheduleKey = dayKey;
        const d = findActor(st.row);
        if (!d || d.respawning || d.hp <= 0) {
          spawnBoss(bossId, 'scheduled');
        }
      }
    }
  }

  function status(ts = now()) {
    return rows.map((row) => {
      const st = state.get(row.id);
      const d = findActor(row);
      const alive = d ? d.hp > 0 && !d.respawning : st.respawnAt === 0;
      const hp = d ? d.hp : 0;
      const maxHp = d ? d.maxHp : 0;
      const percent = d ? (alive ? Math.max(1, Math.floor((100 * hp) / Math.max(1, maxHp))) : 0) : (alive ? 100 : 0);
      return {
        id: row.id,
        name: row.name,
        map: row.map,
        sceneId: row.sceneId,
        x: row.x,
        y: row.y,
        times: row.times,
        alive,
        loaded: !!d,
        hp,
        maxHp,
        percent,
        enraged: !!d?.bossState?.enraged,
        respawnInSec: st.respawnAt > ts ? Math.ceil((st.respawnAt - ts) / 1000) : 0,
        lastKiller: st.lastKiller,
        topDamage: rankingOf(row.id, 5),
      };
    });
  }

  return {
    rows,
    isWorldBoss,
    applyToughness,
    mitigateDamage,
    recordDamage,
    rankingOf,
    onKilled,
    spawnBoss,
    spawnAll,
    tickBossAI,
    tick,
    status,
  };
};
module.exports.rules = RULES;
