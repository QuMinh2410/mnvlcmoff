const defs=new Map(require('../../data/mount-skills.json').map(d=>[d.id,d]));
module.exports=function({send,world,targets,canAct,heal,hurt,stats,now=Date.now}){
 return {cast(ws,m,id){const d=defs.get(id),r=ws.role;if(!d||d.useway!==1||!m.skills.includes(id)||!canAct(ws)||now()<(m.cooldowns[id]||0)||now()<(m.castUntil||0))return;
  const all=[...targets(ws)].filter(t=>t.hp>0&&t.entity.scene===r.scene),distance=t=>Math.max(Math.abs(t.x-r.x),Math.abs(t.y-r.y));
  const target=all.find(t=>t.id===ws.mountTarget)||all.sort((a,b)=>distance(a)-distance(b))[0];
  if(d.shortType!==1&&(!target||distance(target)>(id===55002?4:12)))return;
  const cd=d.cd||10000;m.cooldowns[id]=now()+cd;m.castUntil=now()+1000;
  send(ws,2093,w=>w.i32(id).u32(cd).u32(cd));
  const victimId=d.shortType===1?r.id:target.id;
  for(const peer of world.observers(ws.entity)){send(peer,2092,w=>w.u32(r.id).i32(id).u32(victimId).u16(200).i16(r.x).i16(r.y));send(peer,2094,w=>w.u32(r.id).i32(id));}
  if(d.shortType===1){heal(ws,id,Math.max(1,m.grade*10));return;}
  const victims=id===55004?all.filter(t=>distance(t)<=6):[target];
  for(const t of victims)hurt(ws,t,id,Math.max(1,Math.floor(stats(ws.role).atk*.5+m.grade*10)));
 }};
};
