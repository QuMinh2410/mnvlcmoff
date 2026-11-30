// Client LOOK_LANGBA=53: bit1 on foot, bit2 mounted (chunk-IHQ6HGSG/RULH24N7).
const {level}=require('../combat/skill-stats.cjs');
function flags(role,{now=Date.now()}={}) {
  if(!level(role,58007))return 0;
  let result=0;
  if((role.langbaSeals?.footUntil||0)>now)result|=1;
  if((role.langbaSeals?.mountUntil||0)>now)result|=2;
  return result;
}
module.exports={flags};
// Real item IDs, icons and validity from resolved-data/original-mall.json.
const seals={990403:{key:'footUntil',icon:24010},990404:{key:'mountUntil',icon:21012}};
const validity=3*24*60*60*1000;
function writeState(w,role,now=Date.now()) {
  w.u8(level(role,58007)?1:0);
  for(const {key,icon} of Object.values(seals))w.u32(Math.max(0,Math.ceil(((role.langbaSeals?.[key]||0)-now)/1000))).i32(icon);
  return w;
}
function use(ws,item,count,{now=Date.now(),notify=()=>{},changed=()=>{},save=()=>{}}={}) {
  const seal=seals[item.id];if(!seal)return false;
  if(!ws.ready||!ws.entity||!level(ws.role,58007)||count!==1||item.count<1||(ws.role.combat?.hp??1)<=0){notify('Cần học Lăng Ba Vi Bộ và dùng từng Ấn khi đã vào bản đồ.');return true;}
  const r=ws.role;r.langbaSeals ||= {};
  r.langbaSeals[seal.key]=Math.max(now,r.langbaSeals[seal.key]||0)+validity;
  item.count--;save();changed(ws);return true;
}
module.exports={flags,seals,validity,writeState,use};
