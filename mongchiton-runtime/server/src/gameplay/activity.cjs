// Activity panel (Hoạt động), main.js `activity` module + chunk-JPJB2LUO (opcodes) + chunk-R7R6YKHH
// (readers), build 7c1bebf98598:
//   C950 BossInfo (no body)            → S970 Boss: str next, i32 secs, u8 n × {i32 id, str name,
//        u16 level, i32 model, str map, i32 sceneId, i16 x, i16 y, u8 percent (0 = chưa hiện),
//        str killer, i32 killerId, u8 killerOnline, str des, str skill}
//   C951 List u8 tab (1 ngày, 2 phó bản, 3 PK), u16 page → S971 List: u8 tab, u16 page, u16 pages,
//        u8 n × card (layout in chunk-R7R6YKHH `c`)
// Only the BOSS tab is filled: every row comes from verified data. The boss, its home map and its
// schedule are world.json `info` (bossId/bossName/time); the lair, grid point and portrait model
// (avatarId) are the play.volamcm.com reference tables. Percent is the live HP of the lair's boss.
// The card tabs answer with an empty page: the client ships no activity catalog and the card art ids
// (`res/ui/huodong/<activeId>.swf`) have no verified mapping to activities.
const worldScenes = require('../../../resolved-data/world.json').scenes;
const points = require('../../../resolved-data/volamcm/monster-points.json');
const models = require('../../../resolved-data/volamcm/monster-models.json');

function bossRows() {
  const fuben = new Set(worldScenes.filter(s => s.isFuben).map(s => s.id)), name = new Map(worldScenes.map(s => [s.id, s.name]));
  const rows = [];
  for (const s of worldScenes) {
    const id = s.info?.bossId, model = models[id];
    if (!id || !model || rows.some(r => r.id === id)) continue;
    const lair = Object.entries(points).map(([k, v]) => [Number(k), v.find(p => p.monsterId === id)]).find(([k, p]) => p && !fuben.has(k));
    if (!lair) continue;
    const [sceneId, point] = lair;
    rows.push({ id, name: model.name, model: model.avatarId, sceneId, map: name.get(sceneId) || '', x: point.gridX, y: point.gridY,
      times: String(s.info.time || '').split(',').map(t => t.trim()).filter(t => /^\d{1,2}:\d{2}$/.test(t)),
      des: `Bản đồ: ${s.name}.` + (s.info.time ? ` Giờ xuất hiện: ${s.info.time}.` : '') });
  }
  const secretBoss = require('./secret-chamber.cjs').bossRow();
  if (secretBoss && !rows.some(r => r.id === secretBoss.id)) rows.push(secretBoss);
  return rows;
}

module.exports = function activity({ send, clients, collision, actors = () => null, now = () => Date.now() }) {
  const rows = bossRows(), killers = new Map(), levels = new Map();
  const online = id => [...clients].some(p => p.readyState === 1 && p.role?.id === id);
  function level(row) {
    if (row.level) return row.level;
    if (!levels.has(row.id)) {
      const grid = collision?.maps?.get(row.sceneId);
      levels.set(row.id, grid ? require('./monsters.cjs').spawns(row.sceneId, grid).find(m => m.cfgId === row.id)?.level || 0 : 0);
    }
    return levels.get(row.id);
  }
  function percent(row) {
    const list = actors(row.sceneId);
    if (!list) return 100;                       // lair not loaded yet: the boss spawns with the first visitor
    const alive = [...list.values()].filter(d => d.cfgId === row.id && d.hp > 0 && !d.respawning);
    if (!alive.length) return 0;
    return Math.max(1, Math.floor(100 * Math.max(...alive.map(d => d.hp / d.maxHp))));
  }
  // Next scheduled appearance (local server time) across the verified schedules.
  function next() {
    const t = new Date(now()), times = [...new Set(rows.flatMap(r => r.times))];
    let best = null;
    for (const time of times) {
      const [h, m] = time.split(':').map(Number), at = new Date(t);
      at.setHours(h, m, 0, 0);
      if (at <= t) at.setDate(at.getDate() + 1);
      if (!best || at < best.at) best = { at, time };
    }
    return best ? { text: best.time, secs: Math.ceil((best.at - t) / 1000) } : { text: '', secs: 0 };
  }
  function boss(ws) {
    const n = next();
    send(ws, 970, w => {
      w.str(n.text).i32(n.secs).u8(rows.length);
      for (const row of rows) {
        const k = killers.get(row.id);
        w.i32(row.id).str(row.name).u16(level(row)).i32(row.model).str(row.map).i32(row.sceneId).i16(row.x).i16(row.y)
          .u8(percent(row)).str(k?.name || '').i32(k?.id || 0).u8(k && online(k.id) ? 1 : 0).str(row.des).str('');
      }
    });
  }
  function killed(d, killer) {
    const row = rows.find(r => r.id === d.cfgId && r.sceneId === d.entity?.scene);
    const ws = row && [...clients].find(p => p.role?.id === killer);
    if (ws) killers.set(row.id, { id: killer, name: ws.role.name });
  }
  function handle(ws, id, b) {
    if (id === 950) { if (ws.ready) boss(ws); return true; }
    if (id === 951) { if (ws.ready) send(ws, 971, w => w.u8(b[0]).u16(1).u16(1).u8(0)); return true; }
    return false;
  }
  return { handle, killed, rows };
};
