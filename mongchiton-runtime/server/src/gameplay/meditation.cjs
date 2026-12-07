// Client C355 toggles sitting; S116 LOOK_SIT (7) drives its sitting animation.
module.exports = function ({ send, world, auto, allowed, notice }) {
  function stop(ws) {
    if (!ws?.role?.meditating) return;
    delete ws.role.meditating;
    sync(ws);
  }
  function sync(ws) {
    if (!ws.entity) return;
    const peers = new Set(world.observers(ws.entity));
    peers.add(ws);
    for (const peer of peers) send(peer, 116, w => {
      w.u32(ws.role.id);
      require('./appearance.cjs').write(w, ws.role);
    });
  }
  function handle(ws, id, b) {
    if (id !== 355) return false;
    if (b.length) throw Error('meditation length');
    if (!ws.ready || !ws.entity) return true;
    if (ws.role.meditating) { stop(ws); return true; }
    if (!allowed(ws)) { notice(ws, 'Không thể ngồi thiền lúc này.'); return true; }
    auto.stop(ws);
    ws.role.meditating = true;
    sync(ws);
    return true;
  }
  function tick(ws, { stats, mana, zhenqiMult = 1, spouseBonus = 1, onChange = () => {}, onZhenqi = () => {}, save = () => {}, now = Date.now() } = {}) {
    const r = ws?.role;
    if (!ws?.ready || !r?.meditating) return;
    if (!allowed(ws)) { stop(ws); return; }
    if (now < (ws.nextMeditateAt || 0)) return;
    ws.nextMeditateAt = now + 5000;
    const max = stats(r);
    let changed = false;
    const curHp = Math.min(max.hp, r.combat?.hp ?? max.hp);
    if (curHp < max.hp) { r.combat.hp = Math.min(max.hp, curHp + Math.max(1, Math.floor(max.hp * 0.05))); changed = true; }
    const curMp = mana(ws);
    if (curMp < max.mp) { r.combat.mp = Math.min(max.mp, curMp + Math.max(1, Math.floor(max.mp * 0.05))); changed = true; }
    r.zhenqi ||= { now: 0, max: 1000000 };
    if (r.zhenqi.now < r.zhenqi.max) {
      const gain = Math.floor((10 + (r.level || 1) * 2) * zhenqiMult * spouseBonus);
      r.zhenqi.now = Math.min(r.zhenqi.max, r.zhenqi.now + gain);
      onZhenqi(ws);
      changed = true;
    }
    if (changed) { onChange(ws); save(); }
  }
  return { handle, stop, tick };
};
