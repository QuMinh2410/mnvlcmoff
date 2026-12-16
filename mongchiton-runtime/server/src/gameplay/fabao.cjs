// Module #2 from tgame/moudels/fabao: Hệ thống Pháp Bảo (Magic Treasures).
// Features: 6 Ancient Treasures (Hồ Lô Thủy Hỏa, Khốn Tiên Thằng, Phiên Thiên Ấn, Âm Dương Kính,
// Hỗn Thiên Lăng, Cửu Long Thần Hỏa Tráo), Lingli pool (up to 1,000,000), cultivation Lv 1..10,
// active equip (+50% stats + combat skill proc), and full integration with gameplay.stats().
const DATA = require('../../data/fabao.json');

const MAX_LV = DATA.maxLevel || 10;
const MAX_LINGLI = DATA.maxLingli || 1000000;
const BY_ID = new Map(DATA.items.map((x) => [x.id, x]));

function init(r) {
  r.fabao ||= { owned: {}, active: 0, lingli: 20000 };
  const f = r.fabao;
  if (!f.owned || typeof f.owned !== 'object') f.owned = {};
  if (!Number.isInteger(f.active)) f.active = 0;
  if (!Number.isInteger(f.lingli) || f.lingli < 0) f.lingli = 0;
  if (f.lingli > MAX_LINGLI) f.lingli = MAX_LINGLI;
  return f;
}

function statsOfOne(def, lv, isActive) {
  if (!def || lv <= 0) return { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0 };
  const lvMult = 1 + (lv - 1) * 0.4;
  const activeMult = isActive ? 1.5 : 1;
  const m = lvMult * activeMult;
  return {
    atk: Math.floor((def.atk || 0) * m),
    def: Math.floor((def.def || 0) * m),
    hp: Math.floor((def.hp || 0) * m),
    crit: Math.floor((def.crit || 0) * m),
    dodge: Math.floor((def.dodge || 0) * m),
  };
}

function totalStats(r) {
  const f = init(r);
  const tot = { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0 };
  for (const [idStr, lv] of Object.entries(f.owned)) {
    const id = Number(idStr);
    const def = BY_ID.get(id);
    if (!def || lv <= 0) continue;
    const s = statsOfOne(def, lv, f.active === id);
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

function procCombat(r, damage, random = Math.random) {
  const f = init(r);
  const out = { extraDamage: 0, heal: 0, rootMs: 0, message: '' };
  if (!f.active || damage <= 0) return out;
  const lv = f.owned[String(f.active)] || 0;
  const def = BY_ID.get(f.active);
  if (!def || lv <= 0) return out;
  if (random() < (def.procChance || 0.1)) {
    const lvScale = 1 + (lv - 1) * 0.05;
    out.extraDamage = Math.floor(damage * (def.extraDamagePct || 0.3) * lvScale);
    if (def.healPct > 0) out.heal = Math.floor((damage + out.extraDamage) * def.healPct);
    if (def.rootMs > 0) out.rootMs = def.rootMs;
    out.message = `Pháp Bảo [${def.name}] kích hoạt ${def.skillName}!`;
  }
  return out;
}

function doChargeLingli(r, amount = 50000) {
  const f = init(r);
  if (f.lingli >= MAX_LINGLI) return { ok: false, error: `Linh Lực Pháp Bảo đã đầy (${MAX_LINGLI.toLocaleString('vi-VN')}).` };
  const addAmt = Math.min(MAX_LINGLI - f.lingli, Math.max(1000, Number(amount) || 50000));
  const cost = Math.floor(addAmt * 2);
  if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để nạp ${addAmt.toLocaleString('vi-VN')} Linh Lực.` };
  r.copper -= cost;
  f.lingli += addAmt;
  return { ok: true, message: `Nạp thành công +${addAmt.toLocaleString('vi-VN')} Linh Lực Pháp Bảo (${f.lingli.toLocaleString('vi-VN')}/${MAX_LINGLI.toLocaleString('vi-VN')})!` };
}

function doUnlock(r, id) {
  const f = init(r);
  const def = BY_ID.get(Number(id));
  if (!def) return { ok: false, error: 'Không tìm thấy Pháp Bảo này.' };
  const k = String(def.id);
  if ((f.owned[k] || 0) > 0) return { ok: false, error: `Bạn đã sở hữu [${def.name}] rồi.` };
  const cost = def.unlockCopper || 100000;
  if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để kích hoạt [${def.name}].` };
  r.copper -= cost;
  f.owned[k] = 1;
  if (!f.active) f.active = def.id;
  return { ok: true, message: `Kích hoạt thành công Pháp Bảo [${def.name}] (Cấp 1)!` };
}

function doCultivate(r, id) {
  const f = init(r);
  const def = BY_ID.get(Number(id));
  if (!def) return { ok: false, error: 'Không tìm thấy Pháp Bảo này.' };
  const k = String(def.id);
  const cur = f.owned[k] || 0;
  if (cur <= 0) return doUnlock(r, def.id);
  if (cur >= MAX_LV) return { ok: false, error: `[${def.name}] đã đạt cấp tối đa (${MAX_LV}/${MAX_LV}).` };
  const needLingli = (def.lingliPerLv || 5000) * cur;
  const needCopper = Math.floor((def.unlockCopper || 100000) * 0.5 * cur);
  if (f.lingli < needLingli) return { ok: false, error: `Cần ${needLingli.toLocaleString('vi-VN')} Linh Lực (hiện có ${f.lingli.toLocaleString('vi-VN')}). Hãy bấm "Nạp Linh Lực"!` };
  if ((r.copper || 0) < needCopper) return { ok: false, error: `Cần ${needCopper.toLocaleString('vi-VN')} đồng để tu luyện [${def.name}] lên cấp ${cur + 1}.` };
  f.lingli -= needLingli;
  r.copper -= needCopper;
  f.owned[k] = cur + 1;
  return { ok: true, message: `Tu luyện Pháp Bảo [${def.name}] thành công lên Cấp ${cur + 1}/${MAX_LV}!` };
}

function doCultivateMax(r, id) {
  let count = 0;
  let lastErr = '';
  for (let i = 0; i < MAX_LV; i++) {
    const res = doCultivate(r, id);
    if (!res.ok) { lastErr = res.error; break; }
    count++;
  }
  if (count === 0) return { ok: false, error: lastErr || 'Không thể tu luyện thêm.' };
  return { ok: true, message: `Tu luyện nhanh Pháp Bảo thành công (+${count} cấp)!` };
}

function doEquip(r, id) {
  const f = init(r);
  const def = BY_ID.get(Number(id));
  if (!def) return { ok: false, error: 'Không tìm thấy Pháp Bảo này.' };
  if (!(f.owned[String(def.id)] > 0)) return { ok: false, error: `Chưa kích hoạt [${def.name}].` };
  f.active = def.id;
  return { ok: true, message: `Đã xuất chiến Pháp Bảo [${def.name}] (+50% chỉ số & kích hoạt ${def.skillName})!` };
}

function summary(r) {
  const f = init(r);
  const activeDef = BY_ID.get(f.active) || null;
  const ownedCount = Object.values(f.owned).filter((v) => v > 0).length;
  return {
    copper: r.copper || 0,
    lingli: f.lingli,
    maxLingli: MAX_LINGLI,
    maxLevel: MAX_LV,
    ownedCount,
    totalCount: DATA.items.length,
    active: f.active,
    activeName: activeDef ? activeDef.name : 'Chưa xuất chiến',
    total: totalStats(r),
    items: DATA.items.map((def) => {
      const lv = f.owned[String(def.id)] || 0;
      const isActive = f.active === def.id;
      return {
        ...def,
        level: lv,
        isActive,
        stats: statsOfOne(def, Math.max(1, lv), isActive),
        nextLingli: lv > 0 && lv < MAX_LV ? (def.lingliPerLv || 5000) * lv : 0,
        nextCopper: lv === 0 ? def.unlockCopper : (lv < MAX_LV ? Math.floor((def.unlockCopper || 100000) * 0.5 * lv) : 0),
      };
    }),
  };
}

module.exports = function createFabao() {
  return { init, add, procCombat, summary, doChargeLingli, doUnlock, doCultivate, doCultivateMax, doEquip, data: DATA };
};
module.exports.init = init;
module.exports.add = add;
module.exports.procCombat = procCombat;
module.exports.summary = summary;
module.exports.doChargeLingli = doChargeLingli;
module.exports.doUnlock = doUnlock;
module.exports.doCultivate = doCultivate;
module.exports.doCultivateMax = doCultivateMax;
module.exports.doEquip = doEquip;
module.exports.data = DATA;
