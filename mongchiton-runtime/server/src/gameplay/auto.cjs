const timing=require('../combat/timing.cjs');
const { support, attackSkill, learned } = require("./skill-rules.cjs");
// Wire field order comes from chunk-HX3BBBZL.js (build 7c1bebf98598).
const fields = [
  ["isSupplyHP", "u8"],
  ["hpCount", "u8"],
  ["hpType", "u8"],
  ["isSupplyMP", "u8"],
  ["mpCount", "u8"],
  ["mpType", "u8"],
  ["isSupplySP", "u8"],
  ["spCount", "u8"],
  ["spType", "u8"],
  ["isAutoUseCharExp", "u8"],
  ["isAutoUseCharZhenqi", "u8"],
  ["isAutoUseMountExp", "u8"],
  ["isAutoPickUpEquip", "u8"],
  ["equipMenpai", "u8"],
  ["equipLevel", "i32"],
  ["equipPinZhi", "u8"],
  ["isAutoPickUpTask", "u8"],
  ["isAutoPickUpDrug", "u8"],
  ["isAutoPickUpCaiLiao", "u8"],
  ["isAutoPickUpOther", "u8"],
  ["isAutoPickUpMoney", "u8"],
  ["charSkill", "i32"],
  ["mountSkill", "i32"],
  ["isAutoUseWuShenLinTi", "u8"],
  ["isAutoUseZhanYiJiAng", "u8"],
  ["afkRangeCount", "u8"],
  ["afkTime", "i32"],
  ["isAfkOverComeback", "u8"],
  ["isHideBoss", "u8"],
  ["isAutoUseFlower", "u8"],
  ["isAutoUseMountCaoLiao", "u8"],
  ["isAutoUseHuoLiShenDan", "u8"],
  ["isAutoUseDaMoShi", "u8"],
  ["isAutoUseGeKongDuQi", "u8"],
  ["isAutoUsePuDuCiHang", "u8"],
  ["isAutoUseFuQiShouHu", "u8"],
  ["isAutoUsePoXueKuangSha", "u8"],
  ["isAutoUseNingXueLiHun", "u8"],
  ["isAutoUseAllSKill", "u8"],
];
const configSize = fields.reduce(
  (n, [, type]) => n + (type === "i32" ? 4 : 1),
  0,
);
function defaults() {
  return {
    ...Object.fromEntries(fields.map(([name]) => [name, 0])),
    hpCount: 80,
    mpCount: 60,
    spCount: 50,
    afkRangeCount: 20,
    afkTime: 60,
    isAutoUseAllSKill: 1,
  };
}
function readConfig(b) {
  if (b.length !== configSize) throw Error("auto config length");
  let p = 0,
    c = {};
  for (const [name, type] of fields) {
    c[name] = type === "i32" ? b.readInt32BE(p) : b[p];
    p += type === "i32" ? 4 : 1;
  }
  if (
    c.afkRangeCount < 1 ||
    c.afkRangeCount > 100 ||
    c.afkTime < 1 ||
    c.afkTime > 500 ||
    ["hpCount", "mpCount", "spCount"].some((k) => c[k] > 100)
  )
    throw Error("auto config values");
  return c;
}
function writeConfig(w, c) {
  for (const [name, type] of fields) w[type](c[name] || 0);
}
module.exports = {
  fields,
  configSize,
  defaults,
  readConfig,
  writeConfig,
  createAuto,
};
function createAuto({
  send,
  save,
  definitions,
  targets,
  cast,
  mana,
  now = Date.now,
  needsHealing = () => false,
  supply = () => {},
  loot = () => false,
}) {
  const byId = new Map(definitions.map((d) => [d.id, d]));
  function config(ws) {
    return (ws.role.autoConfig ||= defaults());
  }
  function configPacket(ws) {
    send(ws, 1130, (w) => writeConfig(w, config(ws)));
  }
  function stop(ws) {
    ws.auto = null;
    send(ws, 1131, (w) => w.u8(0));
  }
  function handle(ws, id, b) {
    if (id === 1120) {
      let c = readConfig(b);
      if (c.charSkill && !eligible(ws, c.charSkill)) {
        send(ws, 112, (w) =>
          w.u8(1).str("Chọn chiêu chủ động đã học: phái, Giang Hồ hoặc bang."),
        );
        return true;
      }
      ws.role.autoConfig = c;
      save();
      configPacket(ws);
      send(ws, 1132, (w) => w.u8(0));
      return true;
    }
    if (id === 1122) {
      if (b.length !== 3 || [...b].some((v) => v > 100))
        throw Error("auto values");
      Object.assign(config(ws), {
        hpCount: b[0],
        mpCount: b[1],
        spCount: b[2],
      });
      save();
      configPacket(ws);
      send(ws, 1132, (w) => w.u8(1));
      return true;
    }
    if (id !== 1121) return false;
    if (b.length !== 1 || b[0] > 2) throw Error("auto start");
    if (!ws.ready) {
      send(ws, 1131, (w) => w.u8(0));
      return true;
    }
    if (b[0] === 0) {
      stop(ws);
      return true;
    }
    if (b[0] === 2) {
      if (ws.auto) ws.auto.paused = true;
      return true;
    }
    let t = now(),
      r = ws.role,
      c = config(ws);
    if (ws.auto && ws.auto.scene === r.scene) {
      ws.auto.paused = false;
      ws.auto.moveUntil = 0;
      ws.auto.next = 0;
    } else
      ws.auto = {
        scene: r.scene,
        x: r.x,
        y: r.y,
        deadline: t + c.afkTime * 60000,
        target: 0,
        next: 0,
        cursor: 0,
        paused: false,
      };
    send(ws, 1131, (w) => w.u8(1));
    send(ws, 1133, (w) =>
      w.u8(0).i32(Math.ceil((ws.auto.deadline - t) / 60000)),
    );
    return true;
  }
  function eligible(ws, id) {
    let d = byId.get(+id);
    return learned(ws.role, d) && attackSkill(d);
  }

  function tick(ws) {
    let a = ws.auto;
    if (!a) return;
    let t = now(),
      r = ws.role;
    if (
      !ws.ready ||
      ws.readyState !== 1 ||
      r.scene !== a.scene ||
      t >= a.deadline
    ) {
      stop(ws);
      return;
    }
    if (a.paused || t < a.next) return;
    const c = config(ws),
      distance = (x, y, u, v) => Math.max(Math.abs(x - u), Math.abs(y - v));
    supply(ws,c);
    // Ground drops the auto config asks for come before the next fight (drops.cjs).
    if (loot(ws, c, a, t)) return;
    if (t < (r.combat?.castUntil || 0)) {
      a.next = r.combat.castUntil;
      return;
    }
    // Support checkboxes are separate from the attack-skill dropdown.
    for (const [id, rule] of Object.entries(support)) {
      const d = byId.get(+id);
      if (
        !c[rule.flag] ||
        !learned(r, d) ||
        t < (r.combat?.castUntil || 0) ||
        t < (r.combat?.cooldowns?.[id] || 0) ||
        t < (r.combat?.buffs?.[id]?.until || 0) ||
        mana(ws) < 10
      )
        continue;
      if (rule.kind === "heal" && !needsHealing(ws)) continue;
      let b = Buffer.alloc(8);
      b.writeInt32BE(+id);
      b.writeUInt32BE(r.id, 4);
      cast(ws, 200, b);
      a.next = t + timing.actionDelay(r);
      return;
    }
    let list = targets(ws)
      .filter(
        (d) => d.hp > 0 && distance(a.x, a.y, d.x, d.y) <= c.afkRangeCount,
      )
      .sort(
        (d, e) => distance(r.x, r.y, d.x, d.y) - distance(r.x, r.y, e.x, e.y),
      );
    let target = list.find((d) => d.id === a.target) || list[0];
    if (!target) {
      a.target = 0;
      a.next = t + 500;
      return;
    }
    if (a.target !== target.id) {
      a.target = target.id;
      send(ws, 1134, (w) => w.u32(target.id));
    }
    let skills = c.charSkill
      ? [c.charSkill]
      : Object.keys(r.known || {})
          .map(Number)
          .filter(
            (id) =>
              eligible(ws, id) && (c.isAutoUseAllSKill || r.known[id].slot > 0),
          )
          .sort((x, y) => (r.known[x].slot || 99) - (r.known[y].slot || 99));
    if (!c.charSkill && !skills.includes(50000)) skills.push(50000);
    let id, nextCursor;
    for (let i = 0; i < skills.length; i++) {
      let candidate = skills[(a.cursor + i) % skills.length];
      if (
        eligible(ws, candidate) &&
        t >= (ws.role.combat?.cooldowns?.[candidate] || 0) &&
        (candidate === 50000 || mana(ws) >= 10)
      ) {
        id = candidate;
        nextCursor = (a.cursor + i + 1) % skills.length;
        break;
      }
    }
    if (!id) {
      const readyAt = skills.filter(candidate => eligible(ws, candidate) &&
        (candidate === 50000 || mana(ws) >= 10))
        .map(candidate => r.combat?.cooldowns?.[candidate] || 0)
        .filter(until => until > t);
      a.next = readyAt.length ? Math.min(...readyAt) : t + 250;
      return;
    }
    let def = byId.get(id),
      range = def.range || 1;
    if (distance(r.x, r.y, target.x, target.y) > range) {
      if (t < (a.moveUntil || 0)) return;
      if (a.moves >= 5) {
        stop(ws);
        send(ws, 112, (w) =>
          w.u8(1).str("Không tìm được đường tới mục tiêu tự đánh."),
        );
        return;
      }
      a.moves = (a.moves || 0) + 1;
      send(ws, 1135, (w) => w.i16(target.x).i16(target.y));
      a.moveUntil =
        t + Math.min(10000, 500 + distance(r.x, r.y, target.x, target.y) * 170);
      return;
    }
    a.moveUntil = 0;
    a.moves = 0;
    let b = Buffer.alloc(8);
    b.writeInt32BE(id);
    b.writeUInt32BE(target.id, 4);
    cast(ws, 200, b);
    a.cursor = nextCursor;
    a.next = t + timing.actionDelay(r);
  }
  return { configPacket, handle, tick, stop };
}
