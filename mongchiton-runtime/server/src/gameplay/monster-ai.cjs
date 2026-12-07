// Server owns movement; S105 drives the original walk animation on each client.
const directions=[[-1,0],[0,-1],[1,0],[0,1],[-1,-1],[1,-1],[1,1],[-1,1]];
const distance=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
module.exports=({world,collision,effects,send,alive,hurt,onBossAI=null,random=Math.random})=>{
 const last=new Map();
 function step(d,goal){
  const options=directions.map(([dx,dy])=>({x:d.x+dx,y:d.y+dy})).filter(p=>collision.canStep(d.entity.scene,d.x,d.y,p.x,p.y));
  options.sort((a,b)=>distance(a,goal)-distance(b,goal));
  const p=options[0];if(!p||distance(p,goal)>=distance(d,goal))return false;
  d.direction=directions.findIndex(([dx,dy])=>dx===p.x-d.x&&dy===p.y-d.y);
  // Wire/client direction order is NW,N,NE,E,SE,S,SW,W.
  d.direction=[7,1,3,5,0,2,4,6][d.direction];
  for(const ws of world.observers(d.entity))send(ws,105,w=>w.u32(d.id).u16(100).i16(d.x).i16(d.y).u8(1).u8(d.direction<<4));
  world.move(d.entity,p.x,p.y);d.x=p.x;d.y=p.y;
  return true;
 }
 // `scene` is the world place key: a scene ID, or a private dungeon copy's key.
 return {tick(scene,actors,now=Date.now()){
  if(now-(last.get(scene)||0)<200)return;last.set(scene,now);
  const players=[...(world.instances.get(scene)?.entities.values()||[])].filter(e=>e.peer&&e.peer.ready&&alive(e.peer));
  if(!players.length)return;
  for(const d of actors.values()){
   if(!d.cfgId||[2456,2457].includes(d.cfgId)||d.hp<=0||d.respawning||effects.blocked(d.entity))continue;
   const ai=d.ai ||= {next:now+random()*1500,attack:0,target:0,goal:null};
   if(now<ai.next)continue;
   const slowed = effects.has(d.entity, 53021) || effects.has(d.entity, 5002);
   ai.next=now+(slowed?600:400);
   const home={x:d.spawnX,y:d.spawnY};
   let target=players.find(p=>p.id===ai.target);
   if(target&&(distance(target,home)>12||distance(target,d)>12))target=null;
   if(!target){ai.target=0;if(distance(d,home)>5){step(d,home);continue;}}
   if(target){
    if(onBossAI && onBossAI(d, players, now)) continue;
    if(distance(d,target)>1){step(d,target);continue;}
    if(!collision.canStep(d.entity.scene,d.x,d.y,target.x,target.y)||now<ai.attack)continue;
    const enraged = d.bossState?.enraged;
    ai.attack=now+Math.floor((effects.has(d.entity,53019)?2080:1600)*(enraged?0.75:1));
    for(const ws of world.observers(d.entity))send(ws,214,w=>w.u32(d.id).i32(50000).u8(1).u32(target.id).u16(200));
    hurt(target.peer,d,enraged?1.35:1);continue;
   }
   if(!ai.goal||distance(d,ai.goal)===0){
    ai.goal={x:home.x+Math.floor(random()*9)-4,y:home.y+Math.floor(random()*9)-4};
    ai.next=now+800+random()*1800;
   }else if(!step(d,ai.goal)){ai.goal=null;ai.next=now+1200;}
  }
 },forget(place){last.delete(place);},engage(d,ws){if(d.cfgId&&![2456,2457].includes(d.cfgId)){d.ai ||= {next:0,attack:0,goal:null};d.ai.target=ws.role.id;}}};
};
