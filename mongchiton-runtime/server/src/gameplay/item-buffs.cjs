// Values/durations from resolved-data/original-mall.json and LOCAL rules for drugType:0 buffs.
const rules = Object.freeze({
  2014: { duration:10000, resource:'hp', amount:30000 },
  2015: { duration:10000, resource:'mp', amount:30000 },
  2016: { duration:10000, resource:'pp', amount:1000 },
  2018: { duration: 180000 },
  2019: { duration: 180000 },
  2020: { duration: 180000 },
  2021: { duration: 180000 },
  1101: { duration: 3600000 },
  1102: { duration: 3600000 },
  1103: { duration: 3600000 },
  1111: { duration: 1800000 },
  1216: { duration: 3600000 },
  1217: { duration: 3600000 },
  1015: { duration: 12 * 3600000 },
  80000: { duration: 7 * 86400000 },
  900003: { duration: 180000 },
});
function active(role,id,now=Date.now()) {return (role.combat?.effects?.[id]?.until || 0)>now;}
function modify(role,s,now=Date.now()) {
  if(active(role,2018,now))s.atk=Math.floor(s.atk*1.1);
  if(active(role,2019,now)){s.hp=Math.floor(s.hp*1.1);s.mp=Math.floor(s.mp*1.1);s.pp+=50;}
  if(active(role,2020,now))s.def=Math.floor(s.def*1.1);
  if(active(role,2021,now)){s.crit=Math.floor(s.crit*1.1);s.dodge=Math.floor(s.dodge*1.05);}
  if(active(role,80000,now)){s.atk=Math.floor(s.atk*1.05);s.def=Math.floor(s.def*1.05);}
  if(active(role,900003,now))s.hp=Math.floor(s.hp*1.1);
  return s;
}
function expMultiplier(role,now=Date.now()) {
  if(active(role,1217,now))return 10;
  if(active(role,1216,now))return 5;
  if(active(role,1101,now))return 2;
  if(active(role,80000,now))return 1.5;
  return 1;
}
function mountExpMultiplier(role,now=Date.now()) {return active(role,1103,now)?2:1;}
function zhenqiMultiplier(role,now=Date.now()) {return active(role,1102,now)?2:1;}
function biguanMultiplier(role,now=Date.now()) {return active(role,1015,now)?2:1;}
function create({effects,stats,mana,save,now=Date.now}) {
  function use(ws,item,def,desc,count,notice) {
    const rule=rules[item.id];if(!rule)return false;
    if(!ws.ready||!ws.entity){notice('Hãy đợi nhân vật vào bản đồ.');return true;}
    if(count!==1){notice('Mỗi lần chỉ dùng một thuốc buff.');return true;}
    if(active(ws.role,item.id,now())){notice('Hiệu quả này vẫn còn, chưa cần dùng thêm.');return true;}
    const r=ws.role,max=stats(r);
    if((r.combat.hp??max.hp)<=0){notice('Không thể dùng thuốc khi đã tử vong.');return true;}
    if(effects.blocked(ws.entity)){notice('Không thể dùng thuốc khi đang bị khống chế.');return true;}
    if(rule.resource){
      if((r.combat.pvpUntil||0)>now()){notice('Thuốc hồi phục này vô hiệu khi PK.');return true;}
      const current=rule.resource==='mp'?mana(ws):Math.min(max[rule.resource],r.combat[rule.resource]??max[rule.resource]);
      if(current>=max[rule.resource]){notice('Chỉ số này đã đầy.');return true;}
    }
    // Increasing a resource cap does not refill the resource.
    r.combat.hp=Math.min(max.hp,r.combat.hp??max.hp);
    r.combat.mp=mana(ws);
    r.combat.pp=Math.min(max.pp,r.combat.pp??max.pp);
    item.count--;
    effects.apply(ws.entity,{id:item.id,icon:def.icon,name:def.name,desc,duration:rule.duration,status:0,flags:5,itemBuff:true,...(rule.resource?{tickMs:1000,resource:rule.resource,recovery:rule.amount/rule.duration}: {})});
    save();return true;
  }
  return {use};
}
function recover(ws,e,elapsed,{stats,mana,now=Date.now}) {
  if(!e.resource || !ws?.role)return false;
  if(!ws.ready || (ws.readyState!==undefined&&ws.readyState!==1))return true;
  const r=ws.role,max=stats(r),key=e.resource;
  if((r.combat.hp??max.hp)<=0 || (r.combat.pvpUntil||0)>now())return true;
  const exact=(e.remainder||0)+elapsed*e.recovery,n=Math.floor(exact);e.remainder=exact-n;
  const current=key==='mp'?mana(ws):Math.min(max[key],r.combat[key]??max[key]);
  r.combat[key]=Math.min(max[key],current+n);return true;
}
module.exports={rules,active,modify,expMultiplier,mountExpMultiplier,zhenqiMultiplier,biguanMultiplier,create,recover};
