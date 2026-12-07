// Cổ Mộ Mật Thất (scene 20217): dedicated private-style farming & PVE combo zone
// with fast-respawning mobs (3s) and a super-strong World Boss at center (80, 52)
// that respawns every 8 hours (28,800s). All rules are LOCAL in data/secret-chamber.json;
// resolved-data/ files are never modified on disk.
const CFG = require('../../data/secret-chamber.json');

function applyScenes(scenes) {
  const chamber = scenes.get(CFG.sceneId);
  if (chamber) {
    chamber.name = CFG.name;
    chamber.permitPvp = true;
  }
  const n = CFG.npc;
  if (n) {
    const src = scenes.get(n.sceneId);
    if (src) {
      src.npcs ||= [];
      if (!src.npcs.some((x) => x.id === n.id)) {
        src.npcs.push({
          id: n.id,
          name: n.name,
          nickname: n.nickname || '',
          sceneId: n.sceneId,
          x: n.x,
          y: n.y,
          model: n.model,
          type: n.type ?? 2,
          direction: n.direction ?? 0,
          talk: n.talk || '',
          icon: n.icon || 0,
        });
      }
    }
  }
}

function createHandler({ send, scenes, transfer, notice, save }) {
  const n = CFG.npc;
  const near = (r, x, y, max = 8) => Math.max(Math.abs(r.x - x), Math.abs(r.y - y)) <= max;
  return function handle(ws, id, b) {
    if (!n || !ws.ready) return false;
    const r = ws.role;
    if (id === 300) {
      if (b.length !== 4 || b.readInt32BE(0) !== n.id || r.scene !== n.sceneId) return false;
      const row = scenes.get(n.sceneId)?.npcs?.find((x) => x.id === n.id);
      if (!row || !near(r, row.x, row.y, 8)) return false;
      send(ws, 320, (w) =>
        w
          .i32(n.id)
          .i32(row.icon || 0)
          .i32(0)
          .u8(1)
          .i32(n.func)
          .str(n.funcName)
          .u8(0)
          .u8(0)
          .u8(0)
          .u8(1)
          .u8(0),
      );
      return true;
    }
    if (id === 301) {
      if (b.length !== 8 || b.readInt32BE(0) !== n.id || b.readInt32BE(4) !== n.func) return false;
      const row = scenes.get(n.sceneId)?.npcs?.find((x) => x.id === n.id);
      if (r.scene !== n.sceneId || !row || !near(r, row.x, row.y, 8)) {
        notice(ws, `Hãy đến gặp NPC ${n.name} ở Tương Dương (${n.x}, ${n.y}) để vào ${CFG.name}.`);
        return true;
      }
      if ((r.combat?.hp ?? 1) <= 0) {
        notice(ws, `Không thể vào ${CFG.name} khi đã tử vong.`);
        return true;
      }
      if (transfer?.(ws, CFG.sceneId)) {
        notice(ws, `Đã truyền tống vào ${CFG.name}! Quái đông hồi sinh ${(CFG.mobRespawnMs || 1500) / 1000}s luyện liên trảm, Boss Thế Giới ${CFG.boss.name} ở giữa bản đồ (${CFG.boss.x}, ${CFG.boss.y}).`);
        save?.();
      } else {
        notice(ws, `Hiện không thể truyền tống vào ${CFG.name}.`);
      }
      return true;
    }
    return false;
  };
}

function bossRow() {
  const b = CFG.boss;
  return {
    id: b.id,
    name: b.name,
    level: b.level,
    model: b.model,
    sceneId: CFG.sceneId,
    map: CFG.name,
    x: b.x,
    y: b.y,
    times: b.times || [],
    respawnSeconds: b.respawnSeconds || 28800,
    des: b.des || `Bản đồ: ${CFG.name}. Làm mới mỗi 8 tiếng.`,
  };
}

function findWalkableNear(grid, cx, cy, maxR = 20) {
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x > 2 && y > 2 && x < grid.w - 3 && y < grid.h - 3 && !grid.solid(x, y)) {
          return { x, y };
        }
      }
    }
  }
  return { x: cx, y: cy };
}

function spawns(sceneId, grid) {
  if (sceneId !== CFG.sceneId || !grid) return [];
  const out = [];
  let seq = 0;

  // 1. Center super World Boss (8-hour respawn, handled by world-boss.cjs)
  const b = CFG.boss;
  const bPos = findWalkableNear(grid, b.x, b.y, 15);
  out.push({
    id: 10000000 + sceneId * 1000 + seq++,
    cfgId: b.id,
    name: b.name,
    level: b.level,
    model: b.model,
    maxHp: b.maxHp,
    x: bPos.x,
    y: bPos.y,
    direction: 4,
    exp: b.exp,
    copper: b.copper,
    isSecretChamberBoss: true,
    placement: 'local-secret-chamber',
  });

  // 2. Collect walkable tiles away from entrance (147, 16) and boss center ring (dist >= 10)
  const candidates = [];
  for (let y = 6; y < grid.h - 6; y += 3) {
    for (let x = 6; x < grid.w - 6; x += 3) {
      if (grid.solid(x, y)) continue;
      if (Math.hypot(x - bPos.x, y - bPos.y) < 10) continue;
      if (Math.hypot(x - 147, y - 16) < 10) continue;
      candidates.push({ x, y });
    }
  }

  // Spread farming mobs evenly across the chamber for smooth continuous PVE combo chains
  const totalWant = (CFG.mobs || []).reduce((n, m) => n + (m.count || 0), 0);
  const step = Math.max(1, Math.floor(candidates.length / Math.max(1, totalWant)));
  let cursor = 0;
  for (const mob of CFG.mobs || []) {
    for (let i = 0; i < (mob.count || 0) && candidates.length; i++) {
      const p = candidates[(cursor * step) % candidates.length];
      cursor++;
      out.push({
        id: 10000000 + sceneId * 1000 + seq++,
        cfgId: mob.cfgId,
        name: mob.name,
        level: mob.level,
        model: mob.model,
        maxHp: mob.maxHp,
        x: p.x,
        y: p.y,
        direction: (seq * 2) % 8,
        exp: mob.exp,
        copper: mob.copper,
        fastRespawnMs: CFG.mobRespawnMs || 3000,
        placement: 'local-secret-chamber',
      });
    }
  }
  return out;
}

module.exports = {
  config: CFG,
  sceneId: CFG.sceneId,
  applyScenes,
  createHandler,
  bossRow,
  spawns,
};
