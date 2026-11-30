// Numeric increments are transcribed from the shipped skill descriptions.
function level(role,id) {
  const n=role.known?.[id]?.level;
  return Number.isSafeInteger(n)&&n>0?n:0;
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
module.exports={level,passiveStats,drainAmount,roll};
