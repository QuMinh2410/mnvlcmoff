const skillsCatalog = require('../../data/skills.json');
const skillTab = new Map(skillsCatalog.map((s) => [s.id, s.tab]));
// Numeric increments are transcribed from the shipped skill descriptions.
// A learned skill's level, plus the levels Dịch Cân Kinh, Giáng Long Thập Bát Chưởng,
// Đan Điền, Cảnh Giới, Hộ Thân Phù/Xá Lợi, and full Kinh Mạch (+3) add on top of it.
function bonus(role, id) {
  let add =
    require('../gameplay/dck.cjs').skillBonus(role, id) +
    require('../gameplay/gl18.cjs').skillBonus(role, id);
  const tab = skillTab.get(id);
  if (role.dantian) {
    const t = require('../gameplay/dantian.cjs').tiers(role);
    add += tab === 1 ? t.school : tab === 2 ? t.gangster : t.others;
  }
  if (role.jingjie) {
    const t = require('../gameplay/jingjie.cjs').tiers(role);
    add += tab === 1 ? t.attPhai : tab === 2 ? t.attGiangHo : t.attOther;
  }
  if (role.amulet) {
    const lv = require('../gameplay/amulet.cjs').skillLevels(role);
    add += lv[id] || 0;
  }
  if (role.meridian?.tier >= 1 && role.meridian?.hoThe) add += 3;
  add += require('../gameplay/special-gear.cjs').skillBonus(role, id, tab);
  add += require('../gameplay/luc-long.cjs').skillBonus(role);
  if (role.realDragon) add += require('../gameplay/real-dragon.cjs').skillTierBonus(role);
  return add;
}
function level(role, id) {
  const n = role.known?.[id]?.level;
  return Number.isSafeInteger(n) && n > 0 ? n + bonus(role, id) : 0;
}
function passiveStats(role) {
  return {hp:level(role,53001)*12,mp:level(role,53002)*6,pp:level(role,53003),
    atk:level(role,53004)*4,def:level(role,53005)*2.8,dodge:level(role,53006)*4,crit:level(role,53007)*1.2};
}
function drainAmount(role,victim,damage) {
  const resistance=level(victim||{},53016)*0.015;
  return Math.floor(Math.max(0,damage)*Math.min(1,Math.max(0,level(role,52001)*0.05-resistance)));
}
function roll(chance,random=Math.random){return chance>0&&random()<Math.min(1,chance);}
module.exports={level,bonus,passiveStats,drainAmount,roll};
