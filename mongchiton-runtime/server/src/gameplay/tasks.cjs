// Original task protocol: chunk-2VQ6R7QO, build 7c1bebf98598.
const fs=require('fs'),path=require('path');
const catalogFile=path.join(__dirname,'../../data/tasks.json');
function init(r){return r.tasks ||= {active:{},completed:{}};}
function writeNpc(w,n={}){w.i32(n.id||0).str(n.name||'').i32(n.sceneId||0).str(n.sceneName||'').i16(n.x||0).i16(n.y||0);}
function writeInfo(w,d){
 w.i32(d.id).u8(d.type).str(d.name).u16(d.level).u16(d.upLevel||0).u16(d.endLevel||0).u8(d.canAbandon?1:0).i32(d.premise||0);
 writeNpc(w,d.acceptNpc);writeNpc(w,d.endNpc);w.f64(d.exp||0).f64(d.copper||0).u8(d.rewards.length);
 for(const v of d.rewards)w.i32(v.id).i32(v.count).u8(v.party||0).str(v.name||'').i32(v.icon||0);
 w.u8(d.objectives.length);for(const v of d.objectives)w.u8(v.kind).i32(v.id).i32(v.need).str(v.name||'').i32(v.sceneId||0).str(v.sceneName||'').i16(v.x||0).i16(v.y||0);
 for(const key of ['publishDes','unEndDes','endDes','targetDes'])w.str(d[key]||'');
 w.u8((d.dialogs||[]).length);for(const v of d.dialogs||[]){w.u8(v.type).i32(v.npcId).u8(v.pages.length);for(const p of v.pages)w.i32(p.speakerId).str(p.speakerName).i32(p.speakerIcon).str(p.text).str(p.reply);}
}
module.exports=function({send,save,scenes,reward,onChange,inventory,definitions}){
 const defs=definitions|| (fs.existsSync(catalogFile)?JSON.parse(fs.readFileSync(catalogFile)):[]);
 const byId=new Map(defs.map(d=>[d.id,d]));
 const notice=(ws,text)=>send(ws,112,w=>w.u8(1).str(text));
 function near(r,id){return scenes.get(r.scene)?.npcs?.find(n=>n.id===id&&Math.max(Math.abs(n.x-r.x),Math.abs(n.y-r.y))<=8);}
 function available(r,d){let s=init(r);return !s.active[d.id]&&!s.completed[d.id]&&r.level>=d.level&&(!d.endLevel||r.level<=d.endLevel)&&(!d.premise||s.completed[d.premise]);}
 function counts(r,d){const s=init(r).active[d.id];return d.objectives.map((v,i)=>{
  if(v.kind===3)return Math.min(v.need,(r.inventory?.slots||[]).filter(it=>it.id===v.id&&it.slot>=100).reduce((n,it)=>n+it.count,0));
  if(v.kind===8)return Math.min(v.need,(r.mounts?.list||[]).filter(m=>m.horseId===v.id).length);
  return Math.min(v.need,s?.counts?.[i]||0);
 });}
 function ready(r,d){return counts(r,d).every((n,i)=>n>=d.objectives[i].need);}
 function update(ws,d,state){const c=state===0?d.objectives.map(()=>0):counts(ws.role,d);send(ws,322,w=>{w.i32(d.id).u8(state).u8(c.length);for(const n of c)w.i32(n);});}
 function info(ws,d){send(ws,321,w=>writeInfo(w,d));}
 function marks(ws){const r=ws.role,s=init(r),m=new Map();for(const d of defs){if(available(r,d))m.set(d.acceptNpc.id,1);if(s.active[d.id]&&ready(r,d))m.set(d.endNpc.id,2);}send(ws,323,w=>{w.u16(m.size);for(const [id,mark]of m)w.i32(id).u8(mark);});}
 function sync(ws){const r=ws.role,s=init(r);for(const d of defs){if(s.active[d.id]||available(r,d)){info(ws,d);update(ws,d,s.active[d.id]?(ready(r,d)?2:1):0);}}marks(ws);}
 function result(ws,act,id,ok,npc){send(ws,324,w=>w.u8(act).i32(id).u8(ok?1:0).i32(npc||0));}
 function handle(ws,id,b){
  if(![300,302,303,304,305,306,307].includes(id))return false;
  const length=({300:4,302:8,303:8,304:8,305:4,306:5,307:0})[id];if(b.length!==length)throw Error('task packet length');
  if(!ws.ready)return true;const r=ws.role,s=init(r);
  if(id===307){sync(ws);return true;}
  if(id===306){notice(ws,'Không mở lệnh bỏ qua nhiệm vụ.');return true;}
  if(id===300){const npc=near(r,b.readInt32BE());if(!npc)return false;
   const rows=defs.filter(d=>(d.acceptNpc.id===npc.id&&available(r,d))||(s.active[d.id]&&(d.acceptNpc.id===npc.id||d.endNpc.id===npc.id)));
   // Let the existing merchant handler keep its shop menu.
   if(!rows.length&&['Thuốc','Tạp Hóa','Thợ Rèn','Gấm Vóc','Trang Sức','Luyện Ngựa','Thú Cưỡi'].includes(npc.nickname))return false;
   for(const d of rows)info(ws,d);
   send(ws,320,w=>{w.i32(npc.id).i32(npc.icon||0).i32(0).u8(0).u8(rows.length);for(const d of rows)w.i32(d.id).u8(s.active[d.id]?(ready(r,d)?2:1):0);w.u8(0).u8(1).u8(0);});return true;
  }
  const npc=id===305?0:b.readInt32BE(),tid=b.readInt32BE(id===305?0:4),d=byId.get(tid),act=id===302?1:id===304?2:id===305?3:0;
  const fail=text=>{notice(ws,text);result(ws,act,tid,false,npc);return true;};
  if(!d)return fail('Không tìm thấy nhiệm vụ trong danh mục gốc.');
  if(id===302){
   if(npc!==d.acceptNpc.id||!near(r,npc)||!available(r,d))return fail('Chưa đủ điều kiện nhận nhiệm vụ.');
   if(Object.keys(s.active).length>=30)return fail('Chỉ có thể nhận 30 nhiệm vụ cùng lúc.');
   s.active[tid]={counts:d.objectives.map(()=>0)};
  }else if(id===305){if(!s.active[tid]||!d.canAbandon)return fail('Không thể bỏ nhiệm vụ này.');delete s.active[tid];update(ws,d,4);
  }else if(id===303){
   if(!near(r,npc)||!s.active[tid])return fail('Hãy đến đúng NPC của nhiệm vụ.');
   d.objectives.forEach((v,i)=>{if(v.kind===2&&v.id===npc)s.active[tid].counts[i]=v.need;});
  }else if(id===304){
   if(!s.active[tid]||npc!==d.endNpc.id||!near(r,npc)||!ready(r,d))return fail('Chưa hoàn thành mục tiêu hoặc chưa đến đúng NPC trả nhiệm vụ.');
   const staged=JSON.parse(JSON.stringify(r));
   for(const v of d.objectives){
    if(v.kind===3){let left=v.need;for(const it of staged.inventory?.slots||[])if(it.slot>=100&&it.id===v.id){let n=Math.min(left,it.count);it.count-=n;left-=n;}if(left)return fail('Không đủ vật phẩm để nộp.');staged.inventory.slots=staged.inventory.slots.filter(it=>it.count>0);}
   }
   for(const v of d.rewards){if(v.party&&v.party!==r.party)continue;if(!inventory.grant(staged,v.id,v.count))return fail('Thiếu định nghĩa phần thưởng hoặc túi đồ đã đầy.');}
   if(!Number.isSafeInteger((r.copper||0)+(d.copper||0)))return fail('Vượt giới hạn tiền đồng.');
   if(staged.inventory)r.inventory=staged.inventory;
   reward(r,d.exp||0,d.copper||0);s.completed[tid]=Date.now();delete s.active[tid];update(ws,d,3);inventory.snapshot(ws);onChange(ws);
  }
  save();result(ws,act,tid,true,npc);sync(ws);return true;
 }
 function event(ws,kind,id,scene){const s=init(ws.role);let changed=false;for(const [tid,t]of Object.entries(s.active)){const d=byId.get(Number(tid));if(!d)continue;d.objectives.forEach((v,i)=>{if(v.kind===kind&&v.id===id&&(!v.sceneId||v.sceneId===scene)&&t.counts[i]<v.need){t.counts[i]++;changed=true;}});if(changed)update(ws,d,ready(ws.role,d)?2:1);}if(changed){save();marks(ws);}}
 return {init,handle,sync,event,refresh(ws){const s=init(ws.role);for(const id of Object.keys(s.active)){const d=byId.get(Number(id));if(!d)continue;const signature=JSON.stringify(counts(ws.role,d));ws.taskCounts ||= {};if(ws.taskCounts[id]!==signature){ws.taskCounts[id]=signature;update(ws,d,ready(ws.role,d)?2:1);marks(ws);}}},login(ws){send(ws,325,w=>w.u8(ws.role.party));sync(ws);},definitions:defs};
};
module.exports.init=init;module.exports.writeInfo=writeInfo;
