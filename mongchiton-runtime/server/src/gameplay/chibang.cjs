// Module #1 from tgame/moudels/chiBang: Hệ thống Cánh / Vũ Dực (Wings).
// Features: 8 Wing Tiers, 2 Branches (Thiên Sứ Vũ / Ác Ma Vũ), Chúc Phúc (blessing) breakthrough,
// 2 Wing Skills (Vũ Dực Linh Hóa proc at Tier 3+, Vũ Dực Tâm Hồn at Tier 6+), and Flight Speed toggle.
const DATA = require('../../data/chibang.json');

const MAX_TIER = DATA.maxTier || DATA.tiers.length;

function init(r) {
  r.chibang ||= { tier: 0, branch: 'angel', bless: 0, flying: false };
  const c = r.chibang;
  if (!Number.isInteger(c.tier) || c.tier < 0) c.tier = 0;
  if (c.tier > MAX_TIER) c.tier = MAX_TIER;
  if (!DATA.branches[c.branch]) c.branch = 'angel';
  if (!Number.isInteger(c.bless) || c.bless < 0) c.bless = 0;
  c.flying = !!c.flying;
  return c;
}

function tierDef(tier) {
  return DATA.tiers.find((t) => t.tier === tier) || null;
}

function statsFor(r) {
  const c = init(r);
  if (c.tier <= 0) return { atk: 0, def: 0, hp: 0, sp: 0, crit: 0, dodge: 0 };
  const t = tierDef(c.tier);
  const b = DATA.branches[c.branch] || DATA.branches.angel;
  if (!t) return { atk: 0, def: 0, hp: 0, sp: 0, crit: 0, dodge: 0 };
  return {
    atk: Math.floor(t.atk * b.atkMult),
    def: Math.floor(t.def * b.defMult),
    hp: Math.floor(t.hp * b.hpMult),
    sp: t.sp || 0,
    crit: Math.floor(t.crit * b.critMult),
    dodge: Math.floor(t.dodge * b.dodgeMult),
  };
}

function add(r) {
  const s = statsFor(r);
  return [s.atk, s.def, s.crit, s.dodge, s.hp, 0, s.sp];
}

function procCombat(r, damage, random = Math.random) {
  const c = init(r);
  const out = { extraDamage: 0, heal: 0, message: '' };
  if (c.tier < 3 || damage <= 0) return out;
  // Skill 2 (Tier 6+): Vũ Dực Tâm Hồn passive +20% combat damage
  if (c.tier >= 6) {
    out.extraDamage += Math.floor(damage * (DATA.skills[1]?.extraDamagePct || 0.2));
  }
  // Skill 1 (Tier 3+): Vũ Dực Linh Hóa active proc (+35% damage + 8% lifesteal)
  const sk1 = DATA.skills[0];
  if (sk1 && random() < (sk1.procChance || 0.08)) {
    const bonus = Math.floor(damage * (sk1.extraDamagePct || 0.35));
    out.extraDamage += bonus;
    out.heal = Math.floor((damage + bonus) * (sk1.healPct || 0.08));
    out.message = 'Vũ Dực Linh Hóa kích hoạt: bùng nổ sát thương và hút sinh lực!';
  }
  return out;
}

function wingName(tier, branch) {
  const t = tierDef(tier);
  if (!t) return 'Chưa kích hoạt';
  return branch === 'demon' ? t.demonName : t.angelName;
}

function doUpgrade(r, random = Math.random) {
  const c = init(r);
  if (c.tier >= MAX_TIER) return { ok: false, error: `Vũ Dực đã đạt bậc tối đa (${MAX_TIER}/${MAX_TIER}).` };
  const next = tierDef(c.tier + 1);
  const cost = next.costCopper || 50000;
  if ((r.copper || 0) < cost) {
    return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để nâng Vũ Dực lên bậc ${next.tier}.` };
  }
  r.copper -= cost;
  // Add blessing progress (35%–55% of needBless per click, or instant breakthrough when full)
  const gain = Math.max(25, Math.floor((next.needBless || 100) * (0.35 + random() * 0.2)));
  c.bless += gain;
  if (c.bless >= (next.needBless || 100)) {
    c.tier = next.tier;
    c.bless = 0;
    return {
      ok: true,
      upgraded: true,
      message: `Đột phá Vũ Dực thành công lên Bậc ${c.tier}: ${wingName(c.tier, c.branch)}!`,
    };
  }
  return {
    ok: true,
    upgraded: false,
    message: `Chúc phúc Vũ Dực +${gain} (${c.bless}/${next.needBless}). Tiếp tục nâng để đột phá Bậc ${next.tier}!`,
  };
}

function doUpgradeMax(r) {
  const c = init(r);
  const startTier = c.tier;
  let clicks = 0;
  let lastErr = '';
  for (let i = 0; i < 60 && c.tier < MAX_TIER; i++) {
    const res = doUpgrade(r);
    if (!res.ok) { lastErr = res.error; break; }
    clicks++;
  }
  if (clicks === 0) return { ok: false, error: lastErr || 'Không thể nâng thêm Vũ Dực.' };
  return {
    ok: true,
    message: c.tier > startTier
      ? `Nâng nhanh thành công: Vũ Dực đạt Bậc ${c.tier}/${MAX_TIER} — ${wingName(c.tier, c.branch)}!`
      : `Đã tăng Chúc Phúc Vũ Dực (${c.bless}/${tierDef(c.tier + 1)?.needBless || 0}).`,
  };
}

function doSwitchBranch(r, branch) {
  const c = init(r);
  if (!DATA.branches[branch]) return { ok: false, error: 'Nhánh Vũ Dực không hợp lệ.' };
  c.branch = branch;
  return { ok: true, message: `Đã chuyển sang nhánh [${DATA.branches[branch].name}]${c.tier > 0 ? ': ' + wingName(c.tier, c.branch) : ''}!` };
}

function doToggleFly(r) {
  const c = init(r);
  if (c.tier <= 0) return { ok: false, error: 'Cần kích hoạt Vũ Dực Bậc 1 trở lên mới có thể Phi Hành.' };
  c.flying = !c.flying;
  return { ok: true, message: c.flying ? 'Đã kích hoạt trạng thái Phi Hành Vũ Dực (+15% tốc độ di chuyển)!' : 'Đã tắt trạng thái Phi Hành.' };
}

function summary(r) {
  const c = init(r);
  const next = c.tier < MAX_TIER ? tierDef(c.tier + 1) : null;
  return {
    copper: r.copper || 0,
    tier: c.tier,
    maxTier: MAX_TIER,
    branch: c.branch,
    branchName: DATA.branches[c.branch].name,
    branchDesc: DATA.branches[c.branch].desc,
    icon: DATA.branches[c.branch].icon || 14091,
    iconBig: DATA.branches[c.branch].iconBig || 14066,
    name: wingName(c.tier, c.branch),
    bless: c.bless,
    needBless: next ? next.needBless : 0,
    nextCost: next ? next.costCopper : 0,
    nextName: next ? wingName(next.tier, c.branch) : null,
    flying: c.flying,
    stats: statsFor(r),
    skills: DATA.skills.map((s) => ({ ...s, unlocked: c.tier >= s.unlockTier })),
    tiers: DATA.tiers.map((t) => ({
      tier: t.tier,
      name: c.branch === 'demon' ? t.demonName : t.angelName,
      unlocked: c.tier >= t.tier,
    })),
  };
}

module.exports = function createChiBang() {
  return { init, add, procCombat, summary, doUpgrade, doUpgradeMax, doSwitchBranch, doToggleFly, data: DATA };
};
module.exports.init = init;
module.exports.add = add;
module.exports.procCombat = procCombat;
module.exports.summary = summary;
module.exports.doUpgrade = doUpgrade;
module.exports.doUpgradeMax = doUpgradeMax;
module.exports.doSwitchBranch = doSwitchBranch;
module.exports.doToggleFly = doToggleFly;
module.exports.data = DATA;
