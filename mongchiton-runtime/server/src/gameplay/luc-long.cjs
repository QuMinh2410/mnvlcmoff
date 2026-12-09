// Lục Long (six-dragons) + Kim Phụng Điêu — ported from newer build 29ee050459b0, module m-luc-long.
//   Panel + store/packets: src/chunk-RNZ24AE2.js (enums `P`/`j`; readers `K`/`z`; socket wiring main.js).
//   C 0xc52 (3154) Open:  (empty)
//   S 0xc53 (3155) State: u8 long, u8 dieu, i32 (ignored), i32 (ignored)
//   S 0xc54 (3156) Cfg:   u8 slotCount, slotCount*(i32 pos, u8 slot, i32 ma0, i32 mon10, i32 skill),
//                         u16 monCount, monCount*(i32 monId, u8 star, f64 attack, f64 defence,
//                         f64 crit, f64 dodge, f64 hp, i32 voCong), i32 voCongMax
// ADD-SAFE: 3154-3156 are a fresh range the mirrored build 7c1bebf98598 never uses -> dormant for unowned roles.
// Max-scale stats, 0..10 star upgrade flow (Long Thần Thạch / Bùa Cường Hóa), skill-tier bonuses,
// and 10★ special combat procs are LOCAL rules in server/data/luc-long.json.
const rules = require('../../data/luc-long.json');

const C_OPEN = 0xc52, S_STATE = 0xc53, S_CFG = 0xc54;
const KINDS = ['long', 'dieu'];
const MAX_STAR = rules.maxStar || 10;

function normalizeStars(arr) {
  const out = [-1, -1, -1, -1, -1, -1];
  if (!Array.isArray(arr)) return out;
  for (let i = 0; i < 6; i++) {
    const v = Number(arr[i]);
    if (Number.isInteger(v) && v >= 0) out[i] = Math.min(MAX_STAR, v);
  }
  return out;
}

function init(r) {
  r.luclong ||= { long: false, dieu: false };
  const l = r.luclong;
  l.stars ||= {};
  l.stars.long = normalizeStars(l.stars.long);
  l.stars.dieu = normalizeStars(l.stars.dieu);
  l.long = !!l.long || l.stars.long.some((s) => s >= 0);
  l.dieu = !!l.dieu || l.stars.dieu.some((s) => s >= 0);
  return l;
}

const owns = (l) => l.long || l.dieu;

function statsForForm(kind, index, star) {
  const form = rules.kinds?.[kind]?.forms?.[index];
  if (!form || !Number.isInteger(star) || star < 0) {
    return { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0, voCong: 0 };
  }
  const s = Math.min(MAX_STAR, Math.max(0, star));
  const scale = rules.starScale?.[s] ?? (s + 1) / (MAX_STAR + 1);
  const vcScale = rules.voCongScale?.[s] ?? scale;
  const m = form.max;
  return {
    atk: Math.floor((m.atk || 0) * scale),
    def: Math.floor((m.def || 0) * scale),
    hp: Math.floor((m.hp || 0) * scale),
    crit: Math.floor((m.crit || 0) * scale),
    dodge: Math.floor((m.dodge || 0) * scale),
    voCong: Math.max(1, Math.floor((m.voCong || 0) * vcScale)),
  };
}

function countBagItem(role, itemId) {
  const slots = role?.inventory?.slots || [];
  let total = 0;
  for (const it of slots) {
    if (it.slot >= 100 && it.id === itemId) total += it.count || 1;
  }
  return total;
}

function consumeBagItem(role, itemId, need) {
  if (need <= 0) return true;
  if (countBagItem(role, itemId) < need) return false;
  const slots = role.inventory.slots;
  let left = need;
  for (let i = slots.length - 1; i >= 0 && left > 0; i--) {
    const it = slots[i];
    if (it.slot < 100 || it.id !== itemId) continue;
    const take = Math.min(left, it.count || 1);
    it.count = (it.count || 1) - take;
    left -= take;
    if (it.count <= 0) slots.splice(i, 1);
  }
  return true;
}

const PLAYABLE_SKILLS = {
  long: [59101, 59102, 59103, 59104, 59105, 59106],
  dieu: [59201, 59202, 59203, 59204, 59205, 59206],
};
const ITEM_ICONS = {
  723929: 17316, 723940: 17326, 723951: 17169, 723962: 17176, 723973: 16982, 723984: 17444,
  724542: 52407, 724553: 52432, 724564: 52431, 724575: 52430, 724586: 52450, 724597: 52413,
};

function syncKnownSkills(role) {
  if (!role) return;
  const l = init(role);
  role.known ||= {};
  for (const kind of KINDS) {
    for (let i = 0; i < 6; i++) {
      const sid = PLAYABLE_SKILLS[kind][i];
      const star = l.stars[kind][i];
      if (star >= 0) {
        const prev = role.known[sid];
        role.known[sid] = { level: star + 1, slot: prev?.slot || 0 };
      } else if (role.known[sid]) {
        delete role.known[sid];
      }
    }
  }
}

function bindSlot(role, kind, index, slot) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'Loại Lục Long không hợp lệ.' };
  if (!Number.isInteger(index) || index < 0 || index > 5) return { ok: false, error: 'Thức không hợp lệ.' };
  if (!Number.isInteger(slot) || slot < 0 || slot > 10) return { ok: false, error: 'Ô phím tắt phải từ 1 đến 10 (hoặc 0 để gỡ).' };
  const l = init(role);
  if (l.stars[kind][index] < 0) return { ok: false, error: 'Chưa kích hoạt thức này để đưa vào thanh kỹ năng.' };
  syncKnownSkills(role);
  const sid = PLAYABLE_SKILLS[kind][index];
  if (slot > 0) {
    for (const k of Object.values(role.known)) {
      if (k.slot === slot) k.slot = 0;
    }
  }
  role.known[sid].slot = slot;
  const form = rules.kinds[kind].forms[index];
  return {
    ok: true,
    skillId: sid,
    slot,
    message: slot > 0 ? `Đã đưa ${form.name} vào ô kỹ năng ${slot}!` : `Đã gỡ ${form.name} khỏi thanh phím tắt.`,
  };
}

function breakdown(role) {
  const l = init(role);
  const up = rules.upgrade || {};
  const totals = { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0, voCong: 0 };
  const kindsOut = {};

  for (const kind of KINDS) {
    const cfgKind = rules.kinds[kind];
    const forms = [];
    for (let i = 0; i < cfgKind.forms.length; i++) {
      const f = cfgKind.forms[i];
      const star = l.stars[kind][i];
      const unlocked = star >= 0;
      const cur = unlocked ? statsForForm(kind, i, star) : { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0, voCong: 0 };
      const next = unlocked && star < MAX_STAR ? statsForForm(kind, i, star + 1) : null;
      const playableSkillId = PLAYABLE_SKILLS[kind][i];
      const boundSlot = unlocked ? (role.known?.[playableSkillId]?.slot || 0) : 0;
      const iconId = ITEM_ICONS[f.itemId] || 0;
      totals.atk += cur.atk;
      totals.def += cur.def;
      totals.hp += cur.hp;
      totals.crit += cur.crit;
      totals.dodge += cur.dodge;
      totals.voCong += cur.voCong;
      forms.push({
        index: i,
        name: f.name,
        itemId: f.itemId,
        iconUrl: iconId ? `/cdn/res/data/ico_jpg/icon_${iconId}.jpg` : '',
        skillIconUrl: kind === 'long' ? '/cdn/res/data/ico_jpg/icon_5668.jpg' : '/cdn/res/data/ico_jpg/icon_3135.jpg',
        mon10: cfgKind.mon10[i],
        skillId: cfgKind.skills[i],
        playableSkillId,
        boundSlot,
        special: f.special || '',
        unlocked,
        star,
        maxStar: MAX_STAR,
        stats: cur,
        nextStats: next,
        unlockStones: up.unlockStones || 5,
        upgradeStones: unlocked && star < MAX_STAR ? (up.stonesPerStar?.[star] || 1) : 0,
        upgradeCharms: unlocked && star < MAX_STAR ? (up.charmsPerStar?.[star] || 1) : 0,
        successRate: unlocked && star < MAX_STAR ? (up.successRate?.[star] || 50) : 0,
      });
    }
    kindsOut[kind] = { label: cfgKind.label, owned: l[kind], forms };
  }

  return {
    long: l.long,
    dieu: l.dieu,
    kinds: kindsOut,
    totals,
    specials: {
      tuLongRoot: l.stars.long[3] >= MAX_STAR,
      lucLongToaHon: l.stars.long[5] >= MAX_STAR,
      phungDieuHeal: l.stars.dieu[5] >= MAX_STAR,
    },
    materials: {
      stoneId: up.stoneId || 722444,
      stoneName: up.stoneName || 'Long Thần Thạch',
      stones: countBagItem(role, up.stoneId || 722444),
      charmId: up.charmId || 721637,
      charmName: up.charmName || 'Bùa Cường Hóa',
      charms: countBagItem(role, up.charmId || 721637),
    },
  };
}

// 7-element tuple [atk, def, crit, dodge, hp, mp, pp] for gameplay.cjs stats(r).
function add(role) {
  if (!role?.luclong) return [0, 0, 0, 0, 0, 0, 0];
  const { totals } = breakdown(role);
  return [totals.atk, totals.def, totals.crit, totals.dodge, totals.hp, 0, 0];
}

// Flat bonus skill tiers added to every learned skill via skill-stats.cjs.
function skillBonus(role) {
  if (!role?.luclong) return 0;
  return breakdown(role).totals.voCong;
}

function setStar(role, kind, index, star) {
  if (!KINDS.includes(kind)) throw Error('Loại không hợp lệ.');
  if (!Number.isInteger(index) || index < 0 || index > 5) throw Error('Thức không hợp lệ (0–5).');
  const l = init(role);
  const clamped = star < 0 ? -1 : Math.min(MAX_STAR, star);
  l.stars[kind][index] = clamped;
  l[kind] = l.stars[kind].some((s) => s >= 0);
  syncKnownSkills(role);
  return l;
}

function setAll(role, kind, star) {
  const targets = kind === 'all' ? KINDS : [kind];
  for (const k of targets) {
    if (!KINDS.includes(k)) throw Error('Loại không hợp lệ.');
    for (let i = 0; i < 6; i++) setStar(role, k, i, star);
  }
  return init(role);
}

function unlock(role, kind, index) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'Loại Lục Long không hợp lệ.' };
  if (!Number.isInteger(index) || index < 0 || index > 5) return { ok: false, error: 'Thức không hợp lệ.' };
  const l = init(role);
  if (l.stars[kind][index] >= 0) return { ok: false, error: 'Thức này đã được kích hoạt.' };
  const up = rules.upgrade || {};
  const stoneId = up.stoneId || 722444;
  const need = up.unlockStones || 5;
  if (!consumeBagItem(role, stoneId, need)) {
    return { ok: false, error: `Cần ${need} ${up.stoneName || 'Long Thần Thạch'} để kích hoạt.` };
  }
  l.stars[kind][index] = 0;
  l[kind] = true;
  syncKnownSkills(role);
  const form = rules.kinds[kind].forms[index];
  return { ok: true, message: `Kích hoạt thành công ${form.name} (0★)! Có thể đưa kỹ năng vào ô 1–9.` };
}

function upgrade(role, kind, index, { safe = false, random = Math.random } = {}) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'Loại Lục Long không hợp lệ.' };
  if (!Number.isInteger(index) || index < 0 || index > 5) return { ok: false, error: 'Thức không hợp lệ.' };
  const l = init(role);
  const cur = l.stars[kind][index];
  if (cur < 0) return { ok: false, error: 'Chưa kích hoạt thức này.' };
  if (cur >= MAX_STAR) return { ok: false, error: 'Thức này đã đạt tối đa 10 sao.' };

  const up = rules.upgrade || {};
  const stoneId = up.stoneId || 722444;
  const charmId = up.charmId || 721637;
  const needStones = up.stonesPerStar?.[cur] || 1;
  const needCharms = safe ? (up.charmsPerStar?.[cur] || 1) : 0;

  if (countBagItem(role, stoneId) < needStones) {
    return { ok: false, error: `Cần ${needStones} ${up.stoneName || 'Long Thần Thạch'}.` };
  }
  if (safe && countBagItem(role, charmId) < needCharms) {
    return { ok: false, error: `Cần ${needCharms} ${up.charmName || 'Bùa Cường Hóa'}.` };
  }
  consumeBagItem(role, stoneId, needStones);
  if (safe) consumeBagItem(role, charmId, needCharms);

  const rate = up.successRate?.[cur] ?? 50;
  const success = random() * 100 < rate;
  const form = rules.kinds[kind].forms[index];
  if (success) {
    l.stars[kind][index] = cur + 1;
    return {
      ok: true,
      success: true,
      star: cur + 1,
      message: `Chúc mừng! ${form.name} cường hóa lên ${cur + 1}★ thành công!`,
    };
  }
  const nextStar = safe ? cur : Math.max(0, cur - 1);
  l.stars[kind][index] = nextStar;
  return {
    ok: true,
    success: false,
    star: nextStar,
    message: safe
      ? `Cường hóa ${form.name} thất bại, Bùa Cường Hóa đã bảo vệ giữ nguyên ${cur}★.`
      : `Cường hóa ${form.name} thất bại${nextStar < cur ? `, giảm xuống ${nextStar}★` : ' (giữ 0★)'}.`,
  };
}

// 10★ combat procs evaluated when the player lands a hit.
function procCombat(role, baseDamage, { now = Date.now, random = Math.random } = {}) {
  const out = { extraDamage: 0, heal: 0, rootMs: 0, toaHonMs: 0, messages: [] };
  if (!role?.luclong || baseDamage <= 0) return out;
  const l = init(role);
  const t = now();
  role._lucLongCd ||= {};

  // Tứ Long Thiên Trảo (10★): 20% chance to root target for 5s (5s internal CD).
  if (l.stars.long[3] >= MAX_STAR && t >= (role._lucLongCd.root || 0) && random() < 0.2) {
    role._lucLongCd.root = t + 5000;
    out.rootMs = 5000;
    out.messages.push('Tứ Long Thiên Trảo kích hoạt Thiên Trảo Định Thân (khóa chân 5 giây)!');
  }
  // Lục Long Thời Thừa (10★): 15% chance (15s CD) to trigger Tỏa Hồn Quyết (+25% bonus true damage + inhibit 5s).
  if (l.stars.long[5] >= MAX_STAR && t >= (role._lucLongCd.toaHon || 0) && random() < 0.15) {
    role._lucLongCd.toaHon = t + 15000;
    out.extraDamage += Math.floor(baseDamage * 0.25);
    out.toaHonMs = 5000;
    out.messages.push('Lục Long Thời Thừa kích hoạt Tỏa Hồn Quyết (+25% sát thương chuẩn, phá giáp 5 giây)!');
  }
  // Phong Điêu Chí Tôn (10★): 20% chance (3s CD) to heal 10% of damage dealt.
  if (l.stars.dieu[5] >= MAX_STAR && t >= (role._lucLongCd.heal || 0) && random() < 0.2) {
    role._lucLongCd.heal = t + 3000;
    out.heal = Math.max(1, Math.floor(baseDamage * 0.1));
    out.messages.push(`Phong Điêu Chí Tôn kích hoạt Phụng Vũ Cửu Thiên (+${out.heal.toLocaleString('vi-VN')} SL)!`);
  }
  return out;
}

function buildMonTable(l) {
  const mon = [];
  for (const key of KINDS) {
    if (!l[key]) continue;
    const k = rules.kinds[key];
    for (let i = 0; i < k.mon10.length; i++) {
      const monId = k.mon10[i];
      for (let star = 0; star <= MAX_STAR; star++) {
        const st = statsForForm(key, i, star);
        mon.push({
          monId,
          star,
          attack: st.atk,
          defence: st.def,
          crit: st.crit,
          dodge: st.dodge,
          hp: st.hp,
          voCong: st.voCong,
        });
      }
    }
  }
  return mon;
}

// Active skill metadata for each of the 6 Lục Long & 6 Kim Phụng Điêu forms.
const ACTIVE_SKILLS = {
  long: [
    { cooldownMs: 4000, range: 10, maxTargets: 6, atkMult: 1.4, bonusPerVoCong: 15, vfxSkillId: 51011 },
    { cooldownMs: 5000, range: 11, maxTargets: 8, atkMult: 1.6, bonusPerVoCong: 16, vfxSkillId: 51011 },
    { cooldownMs: 6000, range: 12, maxTargets: 10, atkMult: 1.85, bonusPerVoCong: 18, vfxSkillId: 52001 },
    { cooldownMs: 8000, range: 13, maxTargets: 12, atkMult: 2.1, bonusPerVoCong: 20, rootMs: 5000, vfxSkillId: 53010 },
    { cooldownMs: 9000, range: 14, maxTargets: 14, atkMult: 2.5, bonusPerVoCong: 22, vfxSkillId: 52001 },
    { cooldownMs: 12000, range: 16, maxTargets: 16, atkMult: 3.0, bonusPerVoCong: 25, toaHonMs: 5000, vfxSkillId: 52001 },
  ],
  dieu: [
    { cooldownMs: 4000, range: 10, maxTargets: 6, atkMult: 1.45, bonusPerVoCong: 15, vfxSkillId: 51011 },
    { cooldownMs: 5000, range: 11, maxTargets: 8, atkMult: 1.65, bonusPerVoCong: 16, vfxSkillId: 51011 },
    { cooldownMs: 6000, range: 12, maxTargets: 10, atkMult: 1.9, bonusPerVoCong: 18, vfxSkillId: 52001 },
    { cooldownMs: 8000, range: 13, maxTargets: 12, atkMult: 2.2, bonusPerVoCong: 20, vfxSkillId: 52001 },
    { cooldownMs: 9000, range: 14, maxTargets: 14, atkMult: 2.6, bonusPerVoCong: 22, vfxSkillId: 52001 },
    { cooldownMs: 12000, range: 16, maxTargets: 16, atkMult: 3.1, bonusPerVoCong: 25, healPct: 0.2, vfxSkillId: 52001 },
  ],
};

function checkCast(role, kind, index, { now = Date.now } = {}) {
  if (!KINDS.includes(kind)) return { ok: false, error: 'Loại kỹ năng không hợp lệ.' };
  if (!Number.isInteger(index) || index < 0 || index > 5) return { ok: false, error: 'Ô kỹ năng không hợp lệ.' };
  const l = init(role);
  const star = l.stars[kind][index];
  if (star < 0) return { ok: false, error: 'Chưa kích hoạt thức này để thi triển kỹ năng.' };
  const cfg = ACTIVE_SKILLS[kind][index];
  const form = rules.kinds[kind].forms[index];
  const t = now();
  role._lucLongSkillCd ||= {};
  const cdKey = `${kind}:${index}`;
  const readyAt = role._lucLongSkillCd[cdKey] || 0;
  if (t < readyAt) {
    const leftSec = Math.ceil((readyAt - t) / 1000);
    return { ok: false, error: `${form.name} đang hồi chiêu (${leftSec}s).`, cooldownLeftMs: readyAt - t };
  }
  role._lucLongSkillCd[cdKey] = t + cfg.cooldownMs;
  const st = statsForForm(kind, index, star);
  return { ok: true, form, star, stats: st, cfg, cooldownMs: cfg.cooldownMs };
}

module.exports = function createLucLong({ send, save = () => {} }) {
  function state(ws) {
    const l = init(ws.role);
    send(ws, S_STATE, (w) => w.u8(l.long ? 1 : 0).u8(l.dieu ? 1 : 0).i32(0).i32(0));
  }
  function cfg(ws) {
    const l = init(ws.role);
    const slots = [];
    for (const key of KINDS) {
      if (!l[key]) continue;
      const k = rules.kinds[key];
      for (let i = 0; i < k.skills.length; i++)
        slots.push({ pos: i, slot: i, ma0: Math.max(0, l.stars[key][i]), mon10: k.mon10[i] | 0, skill: k.skills[i] | 0 });
    }
    const mon = owns(l) ? buildMonTable(l) : [];
    const voCongMax = owns(l) ? (rules.voCongMax | 0) : 0;
    send(ws, S_CFG, (w) => {
      w.u8(Math.min(255, slots.length));
      for (const s of slots) w.i32(s.pos).u8(s.slot).i32(s.ma0).i32(s.mon10).i32(s.skill);
      w.u16(Math.min(0xffff, mon.length));
      for (const m of mon)
        w.i32(m.monId | 0).u8(m.star | 0).f64(m.attack || 0).f64(m.defence || 0).f64(m.crit || 0)
          .f64(m.dodge || 0).f64(m.hp || 0).i32(m.voCong | 0);
      w.i32(voCongMax);
    });
  }
  function open(ws) { init(ws.role); state(ws); cfg(ws); }

  function handle(ws, id, b) {
    if (id !== C_OPEN) return false;
    if (b.length !== 0) throw Error('luclong open length');
    if (ws.ready) open(ws);
    return true;
  }
  // Dormant for the mirror: only push if the role actually owns a dragon kind.
  function login(ws) {
    const l = init(ws.role);
    if (owns(l)) {
      syncKnownSkills(ws.role);
      open(ws);
    }
  }

  return {
    init, handle, login, state, cfg, open,
    add, skillBonus, breakdown, unlock, upgrade, setStar, setAll, procCombat, statsForForm, checkCast, bindSlot, syncKnownSkills,
    packets: { C_OPEN, S_STATE, S_CFG, sizes: { [C_OPEN]: 0 } },
  };
};
module.exports.init = init;
module.exports.add = add;
module.exports.skillBonus = skillBonus;
module.exports.breakdown = breakdown;
module.exports.unlock = unlock;
module.exports.upgrade = upgrade;
module.exports.setStar = setStar;
module.exports.setAll = setAll;
module.exports.procCombat = procCombat;
module.exports.statsForForm = statsForForm;
module.exports.checkCast = checkCast;
module.exports.bindSlot = bindSlot;
module.exports.syncKnownSkills = syncKnownSkills;
module.exports.packets = { C_OPEN, S_STATE, S_CFG, sizes: { [C_OPEN]: 0 } };
module.exports.rules = rules;
