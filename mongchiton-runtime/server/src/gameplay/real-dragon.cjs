// Pack B — Kinh Mạch Chân Long (180 Real Dragon acupoints across 8 meridians from xuewei_realdragon.xml).
// Each opened acupoint adds permanent combat stats (doubled over base meridian); completing a full
// meridian activates its Chân Long Thông Mạch bonus + extra skill tiers (+500 tầng / mạch, max +4,000 tầng).
const DATA = require('../../data/real-dragon-meridian.json');

const MERIDIANS = DATA.meridians.map((m, idx) => ({
  ...m,
  // Fix duplicate label on M2 in source XML ("Âm Duy-Chân Long")
  name: m.id === 2 && m.name.includes('Dương Duy') ? m.name.replace('Dương Duy', 'Âm Duy') : m.name,
  order: idx + 1,
}));
const BY_ID = new Map(MERIDIANS.map((m) => [m.id, m]));
const SKILL_TIERS_PER_MERIDIAN = 500;

function init(r) {
  r.realDragon ||= {};
  for (const m of MERIDIANS) {
    const k = String(m.id);
    if (!Number.isInteger(r.realDragon[k]) || r.realDragon[k] < 0) r.realDragon[k] = 0;
    if (r.realDragon[k] > m.nodes.length) r.realDragon[k] = m.nodes.length;
  }
  return r.realDragon;
}

function statsFor(r) {
  const rd = init(r);
  const tot = { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0, voCong: 0 };
  let openedTotal = 0;
  let completedMeridians = 0;

  for (const m of MERIDIANS) {
    const count = rd[String(m.id)] || 0;
    openedTotal += count;
    for (let i = 0; i < count; i++) {
      const n = m.nodes[i];
      if (!n) continue;
      tot.atk += (n.atk || 0) * 10;
      tot.def += (n.def || 0) * 10;
      tot.hp += (n.hp || 0) * 10;
      tot.mp += (n.mp || 0) * 10;
      tot.crit += (n.crit || 0) * 5;
      tot.dodge += (n.dodge || 0) * 5;
      tot.voCong += n.skillAdd || 0;
    }
    if (count >= m.nodes.length) {
      completedMeridians++;
      if (m.bonus) {
        tot.atk += (m.bonus.atk || 0) * 15;
        tot.def += (m.bonus.def || 0) * 15;
        tot.hp += (m.bonus.hp || 0) * 15;
        tot.mp += (m.bonus.mp || 0) * 15;
        tot.crit += (m.bonus.crit || 0) * 10;
        tot.dodge += (m.bonus.dodge || 0) * 10;
      }
      tot.voCong += SKILL_TIERS_PER_MERIDIAN;
    }
  }
  return { tot, openedTotal, completedMeridians };
}

function add(r) {
  const { tot } = statsFor(r);
  return [tot.atk, tot.def, tot.crit, tot.dodge, tot.hp, tot.mp, 0];
}

function skillTierBonus(r) {
  return statsFor(r).tot.voCong;
}

function doOpen(r, meridianId) {
  const rd = init(r);
  const m = BY_ID.get(Number(meridianId)) || MERIDIANS.find((x) => (rd[String(x.id)] || 0) < x.nodes.length);
  if (!m) return { ok: false, error: 'Toàn bộ 8 Kinh Mạch Chân Long đã được đả thông hoàn toàn!' };
  const k = String(m.id);
  const cur = rd[k] || 0;
  if (cur >= m.nodes.length) return { ok: false, error: `${m.name} đã thông toàn bộ (${m.nodes.length}/${m.nodes.length} huyệt).` };
  const node = m.nodes[cur];
  const cost = node.costCopper || 20000;
  if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để đả thông huyệt [${node.name}].` };
  r.copper -= cost;
  rd[k] = cur + 1;
  const done = rd[k] >= m.nodes.length;
  return {
    ok: true,
    message: done
      ? `Đả thông huyệt cuối [${node.name}] — Hoàn thành ${m.name}! (+${SKILL_TIERS_PER_MERIDIAN} tầng võ công)`
      : `Đả thông thành công huyệt [${node.name}] (${rd[k]}/${m.nodes.length})!`,
  };
}

function doOpenMeridian(r, meridianId) {
  let count = 0;
  let lastErr = '';
  for (let i = 0; i < 30; i++) {
    const res = doOpen(r, meridianId);
    if (!res.ok) { lastErr = res.error; break; }
    count++;
  }
  if (count === 0) return { ok: false, error: lastErr || 'Không thể đả thông thêm.' };
  return { ok: true, message: `Đã đả thông nhanh +${count} huyệt vị Chân Long!` };
}

function doOpenAll(r) {
  let count = 0;
  let lastErr = '';
  for (const m of MERIDIANS) {
    while ((init(r)[String(m.id)] || 0) < m.nodes.length) {
      const res = doOpen(r, m.id);
      if (!res.ok) { lastErr = res.error; break; }
      count++;
    }
  }
  if (count === 0) return { ok: false, error: lastErr || 'Không thể đả thông thêm.' };
  return { ok: true, message: `Đã đả thông nhanh tổng cộng +${count} huyệt vị Chân Long!` };
}

function summary(r) {
  const rd = init(r);
  const { tot, openedTotal, completedMeridians } = statsFor(r);
  const totalNodes = MERIDIANS.reduce((s, m) => s + m.nodes.length, 0);
  return {
    copper: r.copper || 0,
    openedTotal,
    totalNodes,
    completedMeridians,
    totalMeridians: MERIDIANS.length,
    total: tot,
    meridians: MERIDIANS.map((m) => {
      const opened = rd[String(m.id)] || 0;
      const next = opened < m.nodes.length ? m.nodes[opened] : null;
      return {
        id: m.id,
        name: m.name,
        opened,
        total: m.nodes.length,
        completed: opened >= m.nodes.length,
        nextName: next ? next.name : null,
        nextCost: next ? (next.costCopper || 20000) : 0,
      };
    }),
  };
}

module.exports = function createRealDragon() {
  return { init, add, skillTierBonus, summary, doOpen, doOpenMeridian, doOpenAll, data: { meridians: MERIDIANS } };
};
module.exports.init = init;
module.exports.add = add;
module.exports.skillTierBonus = skillTierBonus;
module.exports.summary = summary;
module.exports.doOpen = doOpen;
module.exports.doOpenMeridian = doOpenMeridian;
module.exports.doOpenAll = doOpenAll;
module.exports.data = { meridians: MERIDIANS };
