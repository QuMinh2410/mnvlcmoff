// Pack B — Hệ thống Mỹ Nhân (45 Beauties converted from official program526 meiren.xml).
// Players can recruit Beauties (copper), star-upgrade them 1..10★, and deploy 1 active companion (+50% bonus).
const DATA = require('../../data/meiren.json');

const MAX_STAR = DATA.maxStar || 10;
const BY_ID = new Map(DATA.meirens.map((m) => [m.id, m]));
const COLOR_LABEL = { 1: 'Lục', 2: 'Lam', 3: 'Tím', 4: 'Thần' };

function init(r) {
  r.meiren ||= { owned: {}, active: 0 };
  if (!r.meiren.owned || typeof r.meiren.owned !== 'object') r.meiren.owned = {};
  if (!Number.isInteger(r.meiren.active)) r.meiren.active = 0;
  return r.meiren;
}

function statsOfOne(def, star, isActive) {
  if (!def || star <= 0) return { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0 };
  const starMult = 1 + (star - 1) * 0.35;
  const activeMult = isActive ? 1.5 : 1;
  const m = starMult * activeMult;
  return {
    atk: Math.floor((def.atk || 0) * m),
    def: Math.floor((def.def || 0) * m),
    hp: Math.floor((def.hp || 0) * m),
    crit: Math.floor((def.crit || 0) * m),
    dodge: Math.floor((def.dodge || 0) * m),
  };
}

function totalStats(r) {
  const st = init(r);
  const tot = { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0 };
  for (const [idStr, star] of Object.entries(st.owned)) {
    const id = Number(idStr);
    const def = BY_ID.get(id);
    if (!def || star <= 0) continue;
    const s = statsOfOne(def, star, st.active === id);
    tot.atk += s.atk;
    tot.def += s.def;
    tot.hp += s.hp;
    tot.crit += s.crit;
    tot.dodge += s.dodge;
  }
  return tot;
}

function add(r) {
  const t = totalStats(r);
  return [t.atk, t.def, t.crit, t.dodge, t.hp, 0, 0];
}

function upgradeCost(def, curStar) {
  return Math.floor((def.costCopper || 50000) * (curStar + 1));
}

function doRecruit(r, id) {
  const st = init(r);
  const def = BY_ID.get(Number(id));
  if (!def) return { ok: false, error: 'Không tìm thấy Mỹ Nhân này.' };
  const k = String(def.id);
  if ((st.owned[k] || 0) > 0) return { ok: false, error: `Bạn đã chiêu mộ ${def.name} rồi.` };
  const cost = def.costCopper || 50000;
  if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để chiêu mộ ${def.name}.` };
  r.copper -= cost;
  st.owned[k] = 1;
  if (!st.active) st.active = def.id;
  return { ok: true, message: `Chiêu mộ thành công Mỹ Nhân [${def.name}] (1★)!` };
}

function doStarUp(r, id) {
  const st = init(r);
  const def = BY_ID.get(Number(id));
  if (!def) return { ok: false, error: 'Không tìm thấy Mỹ Nhân này.' };
  const k = String(def.id);
  const cur = st.owned[k] || 0;
  if (cur <= 0) return doRecruit(r, def.id);
  if (cur >= MAX_STAR) return { ok: false, error: `${def.name} đã đạt tối đa ${MAX_STAR}★.` };
  const cost = upgradeCost(def, cur);
  if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để thăng sao ${def.name} lên ${cur + 1}★.` };
  r.copper -= cost;
  st.owned[k] = cur + 1;
  return { ok: true, message: `Thăng sao [${def.name}] thành công lên ${cur + 1}★!` };
}

function doDeploy(r, id) {
  const st = init(r);
  const def = BY_ID.get(Number(id));
  if (!def) return { ok: false, error: 'Không tìm thấy Mỹ Nhân này.' };
  if (!(st.owned[String(def.id)] > 0)) return { ok: false, error: `Chưa sở hữu ${def.name}.` };
  st.active = def.id;
  return { ok: true, message: `Đã xuất chiến Mỹ Nhân [${def.name}] (+50% chỉ số Mỹ Nhân này)!` };
}

function doRecruitAll(r) {
  const st = init(r);
  let count = 0;
  for (const def of DATA.meirens) {
    if ((st.owned[String(def.id)] || 0) > 0) continue;
    const res = doRecruit(r, def.id);
    if (!res.ok) break;
    count++;
  }
  if (count === 0) return { ok: false, error: 'Không đủ đồng hoặc đã chiêu mộ hết 45 Mỹ Nhân.' };
  return { ok: true, message: `Đã chiêu mộ nhanh +${count} Mỹ Nhân!` };
}

const FEMALE_MODELS = [135, 145, 138, 140];

function doRecall(r) {
  const st = init(r);
  if (!st.active) return { ok: false, error: 'Hiện không có Mỹ Nhân nào đang xuất chiến.' };
  const prev = BY_ID.get(st.active);
  st.active = 0;
  return { ok: true, message: `Đã thu hồi Mỹ Nhân${prev ? ' [' + prev.name + ']' : ''}!` };
}

function activeCompanion(r) {
  const st = init(r);
  if (!st.active) return null;
  const def = BY_ID.get(st.active);
  const star = st.owned[String(st.active)] || 0;
  if (!def || star <= 0) return null;
  const model = FEMALE_MODELS[(def.id || 0) % FEMALE_MODELS.length];
  return {
    id: def.id,
    name: `[Mỹ Nhân] ${def.name} ★${star}`,
    star,
    model,
  };
}

function summary(r) {
  const st = init(r);
  const ownedCount = Object.values(st.owned).filter((v) => v > 0).length;
  const activeDef = BY_ID.get(st.active) || null;
  return {
    copper: r.copper || 0,
    ownedCount,
    totalCount: DATA.meirens.length,
    maxStar: MAX_STAR,
    active: st.active,
    activeName: activeDef ? activeDef.name : 'Chưa xuất chiến',
    total: totalStats(r),
    meirens: DATA.meirens.map((def) => {
      const star = st.owned[String(def.id)] || 0;
      const isActive = st.active === def.id;
      return {
        id: def.id,
        name: def.name,
        desc: def.desc,
        color: def.color,
        colorLabel: COLOR_LABEL[def.color] || 'Lục',
        icon: def.icon,
        iconBig: def.iconBig || def.icon,
        needLevel: def.needLevel,
        star,
        isActive,
        stats: statsOfOne(def, Math.max(1, star), isActive),
        nextCost: star === 0 ? def.costCopper : (star < MAX_STAR ? upgradeCost(def, star) : 0),
      };
    }),
  };
}

module.exports = function createMeiren() {
  return { init, add, summary, doRecruit, doStarUp, doDeploy, doRecall, doRecruitAll, activeCompanion, data: DATA };
};
module.exports.init = init;
module.exports.add = add;
module.exports.summary = summary;
module.exports.doRecruit = doRecruit;
module.exports.doStarUp = doStarUp;
module.exports.doDeploy = doDeploy;
module.exports.doRecall = doRecall;
module.exports.doRecruitAll = doRecruitAll;
module.exports.activeCompanion = activeCompanion;
module.exports.data = DATA;
