const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {World}=require('../src/world/world.cjs');
const {Writer}=require('../src/network/codec.cjs');
const {CollisionMaps}=require('../src/map/collision.cjs');
const {loadScenes}=require('../src/world/scene-layers.cjs');
const ROOT=path.resolve(__dirname,'../..');
// Match app.cjs: the base build 7c1bebf98598 plus the optional 29ee050459b0 scene/map layer (where
// chains such as Tàng Kinh Các live), so the loaded dungeon catalog is the same as in production.
const sceneLayer=path.join(ROOT,'resolved-data/scene-29ee050459b0');
const mapLayer=path.join(ROOT,'resolved-data/map-29ee050459b0');
const {scenes}=loadScenes(path.join(ROOT,'resolved-data/scene'),fs.existsSync(sceneLayer)?[sceneLayer]:[]);
const collision=new CollisionMaps(scenes,path.join(ROOT,'resolved-data/map'),fs.existsSync(mapLayer)?[mapLayer]:[]);
const catalog=require('../data/instances.json');
const body=fn=>{const w=new Writer();fn?.(w);return w.bytes();};

// In-process server: real gameplay, world, scenes and terrain; the socket side of app.cjs is simulated.
function harness(){
 const packets=[],clients=new Set();
 const send=(ws,id,fn)=>{const w=new Writer();fn(w);packets.push({ws,id,b:w.bytes()});};
 const world=new World({enter:(ws,e)=>send(ws,103,w=>w.u16(1).u32(e.id)),leave:(ws,e)=>send(ws,104,w=>w.u16(1).u32(e.id))});
 const game=require('../src/gameplay/gameplay.cjs')({send,clients,world,collision,scenes,save:()=>{}});
 let next=200001;
 // C2 ready, as app.cjs handles it.
 function ready(ws){const r=ws.role;ws.ready=true;game.dummy(ws);ws.entity={id:r.id,scene:r.scene,x:r.x,y:r.y,peer:ws,write:()=>{}};world.add(ws.entity);}
 function player(name,{level=100,x=59,y=69}={}){
  const ws={readyState:1,ready:false,role:{id:next++,name,level,party:1,head:10,sex:0,body:158,scene:20002,x,y}};
  game.init(ws.role);clients.add(ws);ready(ws);return ws;
 }
 const of=(ws,id)=>packets.filter(p=>p.ws===ws&&p.id===id);
 const last=(ws,id)=>of(ws,id).at(-1);
 // Follow every pending S102 the way the client does: load the scene, then C2.
 function settle(){for(const ws of clients)if(!ws.ready&&ws.readyState===1)ready(ws);for(const ws of clients)game.tick(ws);}
 function enter(ws,def,mode=1){game.handle(ws,651,body(w=>w.i32(catalog.npc.id).i32(def.floors[0]).u8(mode).u8(0)));settle();}
 function kill(ws,d){
  const r=ws.role;r.combat.castUntil=0;r.combat.cooldowns={};d.hp=1;
  r.x=d.x;r.y=d.y;world.move(ws.entity,d.x,d.y);
  game.handle(ws,6,body(w=>w.u32(d.id)));
 }
 function teamUp(leader,...members){
  for(const m of members){game.handle(leader,421,body(w=>w.u8(1).str(m.role.name)));game.handle(m,422,body(w=>w.u8(1).i32(leader.role.id)));}
 }
 const actors=ws=>[...game.instances.runs.values()].length&&ws.place?[...(world.instances.get(ws.place.key)?.entities.values()||[])].filter(e=>e.actor).map(e=>e.actor):[];
 return {game,world,packets,clients,player,of,last,settle,enter,kill,teamUp,actors,ready,close(){game.effects.close();game.jump.close();}};
}
const boss=catalog.dungeons.find(d=>d.floors[0]===20198),tower=catalog.dungeons.find(d=>d.id===2);
const doanh=catalog.dungeons.find(d=>d.id===113),mecung=catalog.dungeons.find(d=>d.id===114),cangjing=catalog.dungeons.find(d=>d.id===115);
const sees=(h,a,b)=>a.entity.visible.has(b.entity);
const nextPort=(def,i)=>def.nexts?(Array.isArray(def.nexts[i])?{x:def.nexts[i][0],y:def.nexts[i][1]}:null):(def.next||null);
function hudRounds(b){let o=4;o+=2+b.readUInt16BE(o);o+=4+4+1;return {round:b.readUInt16BE(o),rounds:b.readUInt16BE(o+2)};}
function stepFloor(h,ws,def){const p=nextPort(def,ws.place.floor);ws.role.x=p.x;ws.role.y=p.y;h.world.move(ws.entity,p.x,p.y);h.game.handle(ws,654,body(w=>w.i16(p.x).i16(p.y)));h.settle();}
// Walk a chain end to end, clearing every floor that holds monsters. Returns per-floor spawn info.
function traverse(h,ws,def){
 const visited=[],spawns=[];
 for(let guard=0;guard<def.floors.length+2;guard++){
  const idx=ws.place.floor,here=h.actors(ws);
  visited.push(idx);for(const d of here)spawns.push(d);
  for(const d of here)h.kill(ws,d);
  h.settle();
  if(idx>=def.floors.length-1)break;
  stepFloor(h,ws,def);
 }
 return {visited,spawns};
}

test('NPC Truyền Tống offers the instance function and lists the catalog in the client layout',t=>{
 const h=harness();
 try{
  const a=h.player('A');
  h.game.handle(a,300,body(w=>w.i32(1656)));
  const menu=h.last(a,320).b;
  assert.equal(menu.readInt32BE(0),1656);assert.equal(menu[12],1);assert.equal(menu.readInt32BE(13),16);
  h.game.handle(a,650,body(w=>w.i32(1656)));
  const list=h.last(a,670).b;assert.equal(list.readInt32BE(0),1656);assert.equal(list[4],catalog.dungeons.length);
  assert.equal(list.readInt32BE(5),2);assert.equal(list.readInt32BE(9),20038);
  // 2041 travel cannot reach a dungeon floor directly.
  h.game.handle(a,2041,body(w=>w.i32(20198)));
  assert.match(h.last(a,112).b.toString(),/Truyền Tống/);
 }finally{h.close();}
});

test('two solo players get isolated copies of the same dungeon scene',()=>{
 const h=harness();
 try{
  const a=h.player('A'),b=h.player('B');
  assert.equal(sees(h,a,b),true);
  h.enter(a,boss);h.enter(b,boss);
  assert.equal(a.role.scene,20198);assert.equal(b.role.scene,20198);
  assert.equal(h.last(a,102).b.readInt32BE(0),20198,'protocol scene id unchanged');
  assert.notEqual(a.place.key,b.place.key);
  assert.equal(h.world.instances.has(20198),false,'no shared copy');
  assert.equal(sees(h,a,b),false);assert.equal(sees(h,b,a),false);
  const ma=h.actors(a),mb=h.actors(b);
  assert.ok(ma.length>0);assert.equal(ma.length,mb.length);
  assert.deepEqual(ma.map(d=>d.cfgId),mb.map(d=>d.cfgId),'same verified spawn table');
  assert.ok(ma.every(d=>d.cfgId===1082&&d.name==='Hoắc Đô'),'only the scene\'s verified monsters');
  // Damage in A's copy never reaches B.
  h.packets.length=0;h.kill(a,ma[0]);
  assert.equal(ma[0].hp,0);assert.equal(mb[0].hp,mb[0].maxHp);
  assert.equal(h.of(b,110).length,0);assert.ok(h.of(a,110).length>0);
 }finally{h.close();}
});

test('a party shares one copy after the ask/countdown, and two parties stay apart',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,4,10,0,0)});
 const h=harness();
 try{
  const [a,b,c,d]=['A','B','C','D'].map(n=>h.player(n));
  h.teamUp(a,b);h.teamUp(c,d);
  h.enter(b,tower);
  assert.match(h.last(b,674).b.toString(),/đội trưởng/,'only the leader starts');
  h.enter(a,tower);
  const ask=h.last(b,671).b,askId=ask.readInt32BE(0);
  assert.equal(h.last(a,671).b.readInt32BE(0),askId);assert.equal(a.role.scene,20002);
  h.game.handle(b,652,body(w=>w.i32(askId).u8(1)));
  assert.equal(h.last(a,672).b.readInt32BE(0),b.role.id);
  assert.equal(h.last(a,673).b[4],catalog.countdownSecs);
  t.mock.timers.tick(catalog.countdownSecs*1000);h.game.instances.sweep();h.settle();
  assert.equal(a.role.scene,20038);assert.equal(b.role.scene,20038);
  assert.equal(a.place.key,b.place.key);assert.equal(sees(h,a,b),true);
  // Second party, refusal first, then agreement.
  h.enter(c,tower);let id=h.last(d,671).b.readInt32BE(0);
  h.game.handle(d,652,body(w=>w.i32(id).u8(2)));
  assert.match(h.last(c,674).b.toString(),/từ chối/);assert.equal(c.role.scene,20002);
  h.enter(c,tower);id=h.last(d,671).b.readInt32BE(0);h.game.handle(d,652,body(w=>w.i32(id).u8(1)));
  t.mock.timers.tick(catalog.countdownSecs*1000);h.game.instances.sweep();h.settle();
  assert.equal(c.place.key,d.place.key);assert.notEqual(c.place.key,a.place.key);
  assert.equal(sees(h,c,a),false);assert.equal(sees(h,a,c),false);assert.equal(sees(h,c,d),true);
  // HUD: S675 names the instance, floor 1/13.
  const hud=h.last(a,675).b;assert.equal(hud.readInt32BE(0),2);
  // A teammate who was elsewhere joins the running copy.
  const e=h.player('E');h.teamUp(a,e);h.enter(e,tower);
  assert.equal(e.place.key,a.place.key);
 }finally{h.close();}
});

test('floor portal opens when the floor is cleared; finishing rewards and the copy closes',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,4,10,0,0)});
 const h=harness();
 try{
  const a=h.player('A');h.enter(a,tower);
  assert.equal(h.last(a,678).b.at(-1),0,'next-floor port announced closed');assert.equal(h.last(a,678).b.readInt16BE(9),tower.next.x);
  const port=tower.next;
  a.role.x=port.x;a.role.y=port.y;h.world.move(a.entity,port.x,port.y);
  h.game.handle(a,654,body(w=>w.i16(port.x).i16(port.y)));
  assert.equal(a.role.scene,20038);assert.match(h.last(a,112).b.toString(),/Cổng chưa mở/);
  for(const d of h.actors(a))h.kill(a,d);
  const ports=h.last(a,678).b;assert.equal(ports.at(-1),1,'port open after the floor is cleared');
  a.role.x=port.x;a.role.y=port.y;h.world.move(a.entity,port.x,port.y);
  const key=a.place.key;
  h.game.handle(a,654,body(w=>w.i16(port.x).i16(port.y)));h.settle();
  assert.equal(a.role.scene,20039);assert.equal(a.place.floor,1);
  assert.equal(h.world.instances.has(key),true,'earlier floors live until the run ends');
  // Single-floor boss dungeon: clearing completes the run.
  const b=h.player('B');const exp=b.role.exp||0;h.enter(b,boss);
  for(const d of h.actors(b))h.kill(b,d);
  const run=h.game.instances.runs.get(b.place.run);assert.equal(run.done,true);
  const hud=h.last(b,675).b;assert.equal(hud[4+2+hud.readUInt16BE(4)+8],1,'HUD timer stops when finished');
  assert.ok((b.role.exp||0)>exp);
  const bkey=b.place.key;
  t.mock.timers.tick(catalog.closeAfterClearSecs*1000);h.game.instances.sweep();h.settle();
  assert.equal(b.role.scene,20002);assert.equal(b.place,null);assert.equal(h.game.instances.runs.has(run.id),false);
  assert.equal(h.world.instances.has(bkey),false,'copy cleaned up');
 }finally{h.close();}
});

test('timer expiry returns everyone to the entrance and destroys the copy',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,4,10,0,0)});
 const h=harness();
 try{
  const a=h.player('A',{x:58,y:70});h.enter(a,boss);const key=a.place.key;
  t.mock.timers.tick(boss.lifeMinutes*60000-1000);h.game.instances.sweep();assert.equal(a.role.scene,20198);
  t.mock.timers.tick(1000);h.game.instances.sweep();h.settle();
  assert.deepEqual([a.role.scene,a.role.x,a.role.y],[20002,58,70]);
  assert.match(h.of(a,112).map(p=>p.b.toString()).join(),/Hết thời gian/);
  assert.equal(h.last(a,675).b.readInt32BE(0),0,'HUD closed');
  assert.equal(h.world.instances.has(key),false);assert.equal(h.game.instances.runs.size,0);
  assert.equal(a.role.dungeon,undefined);
  // Daily limit counts the entry (local rule: 2 a day for boss dungeons).
  h.enter(a,boss);
  assert.equal(a.role.instanceDaily.counts[boss.id],2);
 }finally{h.close();}
});

test('leaving through the exit portal or logging out empties and removes the copy; re-login lands at the entrance',()=>{
 const h=harness();
 try{
  const a=h.player('A',{x:60,y:69});h.enter(a,boss);const key=a.place.key;
  const exit=scenes.get(20198).trans[0];
  a.role.x=exit.x;a.role.y=exit.y;h.world.move(a.entity,exit.x,exit.y);
  h.game.handle(a,10051,body(w=>w.i16(exit.x).i16(exit.y)));h.game.instances.sweep();h.settle();
  assert.deepEqual([a.role.scene,a.role.x,a.role.y],[20002,60,69]);
  assert.equal(h.world.instances.has(key),false);assert.equal(h.game.instances.runs.size,0);
  // Disconnect inside: the copy is removed, the saved role wakes up at the entrance.
  const b=h.player('B',{x:61,y:70});h.enter(b,boss);const bkey=b.place.key;
  b.readyState=3;h.world.remove(b.entity);h.clients.delete(b);h.game.instances.sweep();
  assert.equal(h.world.instances.has(bkey),false);assert.equal(h.game.instances.runs.size,0);
  assert.equal(b.role.scene,20198);
  h.game.instances.login(b.role);
  assert.deepEqual([b.role.scene,b.role.x,b.role.y],[20002,61,70]);assert.equal(b.role.dungeon,undefined);
  // A role saved on a dungeon floor without a record goes next to the NPC.
  const lost={scene:20045,x:5,y:5};h.game.instances.login(lost);
  assert.equal(lost.scene,20002);assert.ok(Math.abs(lost.x-59)<=3&&Math.abs(lost.y-67)<=3);
 }finally{h.close();}
});

test('normal scenes keep one shared copy keyed by scene id',()=>{
 const h=harness();
 try{
  const a=h.player('A'),b=h.player('B');
  assert.equal(h.world.instances.has(20002),true);assert.equal(a.entity.place,undefined);
  assert.equal(sees(h,a,b),true);
 }finally{h.close();}
});

test('activity BOSS tab lists verified scheduled bosses; card tabs answer an empty page',t=>{
 t.mock.timers.enable({apis:['Date'],now:new Date(2026,11,4,9,0,0)});
 const h=harness();
 try{
  const a=h.player('A');
  h.game.handle(a,950,Buffer.alloc(0));
  const p=h.last(a,970).b;let o=0;const str=()=>{const n=p.readUInt16BE(o);o+=2;const s=p.toString('utf8',o,o+n);o+=n;return s;};
  assert.equal(str(),'12:30');assert.equal(p.readInt32BE(o),3.5*3600);o+=4;
  const n=p[o++];assert.ok(n>=10);
  const id=p.readInt32BE(o);o+=4;assert.equal(id,1082);assert.equal(str(),'Hoắc Đô');o+=2;
  assert.equal(p.readInt32BE(o),10019);o+=4;assert.equal(str(),'Xích Doan');assert.equal(p.readInt32BE(o),20160);
  h.game.handle(a,951,body(w=>w.u8(1).u16(1)));
  assert.deepEqual([...h.last(a,971).b],[1,0,1,0,1,0]);
 }finally{h.close();}
});

test('the Truyền Tống list now carries the three extra chains with their floor counts',()=>{
 const h=harness();
 try{
  const a=h.player('A');
  h.game.handle(a,650,body(w=>w.i32(1656)));
  const b=h.last(a,670).b;
  assert.equal(b[4],catalog.dungeons.length,'every loaded dungeon is offered');
  assert.equal(doanh.floors.length,20);assert.equal(mecung.floors.length,16);assert.equal(cangjing.floors.length,10);
  // The three chains and their scenes resolve and are walkable in the loaded world.
  for(const def of [doanh,mecung,cangjing])for(const f of def.floors){assert.ok(scenes.has(f),'scene '+f+' loaded');assert.ok(collision.maps.get(f),'grid '+f);}
 }finally{h.close();}
});

test('Doanh Trại: solo private copy, HUD, reference-pack monsters only, full 20-floor traverse and cleanup',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,4,10,0,0)});
 const h=harness();
 try{
  const a=h.player('A'),b=h.player('B');
  h.enter(a,doanh);h.enter(b,doanh);
  assert.equal(a.role.scene,doanh.floors[0]);assert.equal(h.last(a,102).b.readInt32BE(0),doanh.floors[0],'protocol scene id unchanged');
  assert.notEqual(a.place.key,b.place.key);assert.equal(h.world.instances.has(doanh.floors[0]),false,'no shared copy');
  assert.equal(sees(h,a,b),false);
  const hud=h.last(a,675).b;assert.equal(hud.readInt32BE(0),113);
  assert.deepEqual(hudRounds(hud),{round:1,rounds:20},'HUD shows floor 1/20');
  const {visited,spawns}=traverse(h,a,doanh);
  assert.deepEqual(visited,doanh.floors.map((_,i)=>i),'reached every one of the 20 floors in order');
  assert.ok(spawns.length>0,'at least some floors spawned monsters');
  for(const d of spawns){assert.ok(Number.isInteger(d.cfgId)&&d.cfgId>0,'verified cfgId '+d.cfgId);assert.equal(d.placement,'reference-pack','reference-pack source only');}
  const run=h.game.instances.runs.get(a.place.run);assert.equal(run.done,true,'finished the chain');
  assert.ok((a.role.exp||0)>0);
  const key=a.place.key;
  t.mock.timers.tick(catalog.closeAfterClearSecs*1000);h.game.instances.sweep();h.settle();
  assert.equal(a.role.scene,20002);assert.equal(a.place,null);assert.equal(h.world.instances.has(key),false,'copy cleaned up');
 }finally{h.close();}
});

test('Mê Cung: 16-floor chain where only one floor has verified monsters still traverses and completes',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,4,10,0,0)});
 const h=harness();
 try{
  const a=h.player('A');h.enter(a,mecung);
  assert.equal(a.role.scene,20033);assert.equal(h.last(a,675).b.readInt32BE(0),114);
  const {visited,spawns}=traverse(h,a,mecung);
  assert.deepEqual(visited,mecung.floors.map((_,i)=>i),'reached all 16 floors');
  assert.ok(spawns.length>0,'the one populated floor spawned');
  for(const d of spawns){assert.ok(Number.isInteger(d.cfgId)&&d.cfgId>0);assert.equal(d.placement,'reference-pack');}
  assert.equal(h.game.instances.runs.get(a.place.run).done,true);
 }finally{h.close();}
});

test('Tàng Kinh Các: data-less chain is enterable, traversable and exitable with no monsters at all',t=>{
 t.mock.timers.enable({apis:['Date','setTimeout'],now:new Date(2026,11,4,10,0,0)});
 const h=harness();
 try{
  const a=h.player('A'),b=h.player('B');
  h.enter(a,cangjing);h.enter(b,cangjing);
  assert.equal(a.role.scene,20231);assert.notEqual(a.place.key,b.place.key,'private copy per player');
  assert.equal(h.last(a,675).b.readInt32BE(0),115,'HUD names the instance');
  assert.deepEqual(hudRounds(h.last(a,675).b),{round:1,rounds:10});
  // Empty floors open their gate on arrival, so the chain walks straight through.
  assert.equal(h.last(a,678).b.at(-1),1,'first gate already open (no monsters to clear)');
  const {visited,spawns}=traverse(h,a,cangjing);
  assert.deepEqual(visited,cangjing.floors.map((_,i)=>i),'reached all 10 floors');
  assert.equal(spawns.length,0,'no monsters anywhere in the data-less chain');
  const run=h.game.instances.runs.get(a.place.run);assert.equal(run.done,true,'final empty floor still completes the run');
  const key=a.place.key;
  t.mock.timers.tick(catalog.closeAfterClearSecs*1000);h.game.instances.sweep();h.settle();
  assert.equal(a.role.scene,20002);assert.equal(a.place,null);assert.equal(h.world.instances.has(key),false);
  // The other copy can also simply walk out of the entrance exit.
  const exit=scenes.get(20231).trans.find(tr=>tr.target===20002);
  b.role.x=exit.x;b.role.y=exit.y;h.world.move(b.entity,exit.x,exit.y);
  h.game.handle(b,654,body(w=>w.i16(exit.x).i16(exit.y)));h.game.instances.sweep();h.settle();
  assert.equal(b.role.scene,20002);assert.equal(b.place,null);
 }finally{h.close();}
});
