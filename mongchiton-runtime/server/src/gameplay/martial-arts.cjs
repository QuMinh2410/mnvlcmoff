// Pack A Martial Arts & Internal Cultivation systems converted from official VLCM program526 XMLs:
// 1. Cửu Dương Thần Công (jiuyangshengong.xml — 9 tiers)
// 2. Bát Quái Chưởng (baguazhang.xml — 8 tiers)
// 3. Khí Hải (qihai.xml — 8 acupoints x 10 levels)
// 4. Luyện Thể (lianti.xml — 8 realms)
// 5. Tứ Linh Trận (4lingzhen.xml — 4 beasts x 10 grades)
const DATA = require('../../data/martial-arts.json');

const QIHAI_MAX_LV = 10;

function init(r) {
  r.martialArts ||= {};
  const m = r.martialArts;
  if (!Number.isInteger(m.jiuyang) || m.jiuyang < 0) m.jiuyang = 0;
  if (!Number.isInteger(m.bagua) || m.bagua < 0) m.bagua = 0;
  if (!Number.isInteger(m.lianti) || m.lianti < 0) m.lianti = 0;
  m.qihai ||= {};
  for (const q of DATA.qihai) {
    const k = String(q.id);
    if (!Number.isInteger(m.qihai[k]) || m.qihai[k] < 0) m.qihai[k] = 0;
  }
  m.lingzhen ||= {};
  for (const b of DATA.lingzhen) {
    const k = String(b.type);
    if (!Number.isInteger(m.lingzhen[k]) || m.lingzhen[k] < 0) m.lingzhen[k] = 0;
  }
  return m;
}

function statsFor(r) {
  const m = init(r);
  const per = {
    jiuyang: { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0 },
    bagua: { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0 },
    qihai: { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0 },
    lianti: { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0 },
    lingzhen: { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0 },
  };

  if (m.jiuyang > 0) {
    const tier = DATA.jiuyang[Math.min(m.jiuyang, DATA.jiuyang.length) - 1];
    if (tier) {
      per.jiuyang.atk = tier.atk || 0;
      per.jiuyang.def = tier.def || 0;
      per.jiuyang.hp = tier.hp || 0;
    }
  }

  if (m.bagua > 0) {
    const tier = DATA.bagua[Math.min(m.bagua, DATA.bagua.length) - 1];
    if (tier) {
      per.bagua.atk = tier.atk || 0;
      per.bagua.def = tier.def || 0;
      per.bagua.hp = tier.hp || 0;
      per.bagua.mp = tier.mp || 0;
      per.bagua.crit = tier.crit || 0;
      per.bagua.dodge = tier.dodge || 0;
    }
  }

  for (const q of DATA.qihai) {
    const lv = Math.min(QIHAI_MAX_LV, m.qihai[String(q.id)] || 0);
    if (lv > 0) {
      per.qihai.atk += (q.atk || 0) * lv;
      per.qihai.def += (q.def || 0) * lv;
      per.qihai.hp += (q.hp || 0) * lv;
      per.qihai.crit += (q.crit || 0) * lv;
      per.qihai.dodge += (q.dodge || 0) * lv;
    }
  }

  if (m.lianti > 0) {
    const tier = DATA.lianti[Math.min(m.lianti, DATA.lianti.length) - 1];
    if (tier) {
      per.lianti.atk = tier.atk || 0;
      per.lianti.def = tier.def || 0;
      per.lianti.hp = tier.hp || 0;
      per.lianti.mp = tier.mp || 0;
      per.lianti.crit = tier.crit || 0;
      per.lianti.dodge = tier.dodge || 0;
    }
  }

  for (const b of DATA.lingzhen) {
    const g = m.lingzhen[String(b.type)] || 0;
    const row = b.grades.find((x) => x.grade === g) || b.grades[0];
    if (row) {
      per.lingzhen.atk += row.atk || 0;
      per.lingzhen.def += row.def || 0;
      per.lingzhen.hp += row.hp || 0;
    }
  }

  const total = { atk: 0, def: 0, hp: 0, mp: 0, crit: 0, dodge: 0 };
  for (const s of Object.values(per)) {
    total.atk += s.atk;
    total.def += s.def;
    total.hp += s.hp;
    total.mp += s.mp;
    total.crit += s.crit;
    total.dodge += s.dodge;
  }
  return { per, total };
}

function add(r) {
  const t = statsFor(r).total;
  return [t.atk, t.def, t.crit, t.dodge, t.hp, t.mp, 0];
}

function upgradeLinear(r, key, table, label) {
  const m = init(r);
  const cur = m[key] || 0;
  if (cur >= table.length) return { ok: false, error: `${label} đã đạt tầng tối đa (${table.length}/${table.length}).` };
  const next = table[cur];
  const cost = next.costCopper || 0;
  if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để nâng ${label} lên tầng ${cur + 1}.` };
  r.copper -= cost;
  m[key] = cur + 1;
  return { ok: true, message: `Nâng ${label} thành công lên tầng ${cur + 1}: ${next.name}!` };
}

function doUpgrade(r, sys, targetId = 0) {
  const m = init(r);
  if (sys === 'jiuyang') return upgradeLinear(r, 'jiuyang', DATA.jiuyang, 'Cửu Dương Thần Công');
  if (sys === 'bagua') return upgradeLinear(r, 'bagua', DATA.bagua, 'Bát Quái Chưởng');
  if (sys === 'lianti') return upgradeLinear(r, 'lianti', DATA.lianti, 'Luyện Thể');

  if (sys === 'qihai') {
    const q = DATA.qihai.find((x) => x.id === Number(targetId)) || DATA.qihai.find((x) => (m.qihai[String(x.id)] || 0) < QIHAI_MAX_LV);
    if (!q) return { ok: false, error: 'Tất cả 8 huyệt Khí Hải đã đạt cấp tối đa!' };
    const k = String(q.id);
    const cur = m.qihai[k] || 0;
    if (cur >= QIHAI_MAX_LV) return { ok: false, error: `${q.name} đã đạt cấp tối đa (${QIHAI_MAX_LV}/${QIHAI_MAX_LV}).` };
    const cost = (q.costCopper || 30000) * (cur + 1);
    if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để nâng ${q.name} lên cấp ${cur + 1}.` };
    r.copper -= cost;
    m.qihai[k] = cur + 1;
    return { ok: true, message: `Đả thông ${q.name} lên cấp ${cur + 1}/${QIHAI_MAX_LV}!` };
  }

  if (sys === 'lingzhen') {
    const b = DATA.lingzhen.find((x) => x.type === Number(targetId)) || DATA.lingzhen.find((x) => (m.lingzhen[String(x.type)] || 0) < x.grades.length - 1);
    if (!b) return { ok: false, error: 'Cả 4 Linh Thú Tứ Linh Trận đã đạt bậc tối đa!' };
    const k = String(b.type);
    const cur = m.lingzhen[k] || 0;
    const maxGrade = b.grades[b.grades.length - 1].grade;
    if (cur >= maxGrade) return { ok: false, error: `Trận ${b.name} đã đạt bậc tối đa (${maxGrade}/${maxGrade}).` };
    const next = b.grades.find((x) => x.grade === cur + 1);
    const cost = next?.costCopper || (cur + 1) * 45000;
    if ((r.copper || 0) < cost) return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để nâng ${b.name} lên bậc ${cur + 1}.` };
    r.copper -= cost;
    m.lingzhen[k] = cur + 1;
    return { ok: true, message: `Nâng Tứ Linh Trận [${b.name}] lên bậc ${cur + 1}/${maxGrade}!` };
  }

  return { ok: false, error: 'Hệ thống võ công không hợp lệ.' };
}

function doUpgradeMax(r, sys, targetId = 0) {
  let count = 0;
  let lastErr = '';
  for (let i = 0; i < 100; i++) {
    const res = doUpgrade(r, sys, targetId);
    if (!res.ok) { lastErr = res.error; break; }
    count++;
  }
  if (count === 0) return { ok: false, error: lastErr || 'Không thể nâng thêm.' };
  return { ok: true, message: `Đã nâng nhanh +${count} bậc thành công!` };
}

function summary(r) {
  const m = init(r);
  const { per, total } = statsFor(r);
  return {
    copper: r.copper || 0,
    total,
    per,
    jiuyang: {
      level: m.jiuyang,
      max: DATA.jiuyang.length,
      current: m.jiuyang > 0 ? DATA.jiuyang[m.jiuyang - 1] : null,
      next: m.jiuyang < DATA.jiuyang.length ? DATA.jiuyang[m.jiuyang] : null,
      tiers: DATA.jiuyang,
    },
    bagua: {
      level: m.bagua,
      max: DATA.bagua.length,
      current: m.bagua > 0 ? DATA.bagua[m.bagua - 1] : null,
      next: m.bagua < DATA.bagua.length ? DATA.bagua[m.bagua] : null,
      tiers: DATA.bagua,
    },
    lianti: {
      level: m.lianti,
      max: DATA.lianti.length,
      current: m.lianti > 0 ? DATA.lianti[m.lianti - 1] : null,
      next: m.lianti < DATA.lianti.length ? DATA.lianti[m.lianti] : null,
      tiers: DATA.lianti,
    },
    qihai: DATA.qihai.map((q) => {
      const lv = m.qihai[String(q.id)] || 0;
      return {
        ...q,
        level: lv,
        max: QIHAI_MAX_LV,
        nextCost: lv < QIHAI_MAX_LV ? (q.costCopper || 30000) * (lv + 1) : 0,
      };
    }),
    lingzhen: DATA.lingzhen.map((b) => {
      const g = m.lingzhen[String(b.type)] || 0;
      const maxG = b.grades[b.grades.length - 1].grade;
      const curRow = b.grades.find((x) => x.grade === g) || b.grades[0];
      const nextRow = b.grades.find((x) => x.grade === g + 1) || null;
      return {
        type: b.type,
        name: b.name,
        grade: g,
        max: maxG,
        atk: curRow.atk,
        def: curRow.def,
        hp: curRow.hp,
        nextCost: nextRow ? nextRow.costCopper : 0,
      };
    }),
  };
}

module.exports = function createMartialArts() {
  return { init, add, summary, doUpgrade, doUpgradeMax, data: DATA };
};
module.exports.init = init;
module.exports.add = add;
module.exports.summary = summary;
module.exports.doUpgrade = doUpgrade;
module.exports.doUpgradeMax = doUpgradeMax;
module.exports.data = DATA;
