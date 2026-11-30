const {test}=require('node:test'),assert=require('node:assert/strict');
const {Writer}=require('../src/network/codec.cjs');
const buffs=require('../src/gameplay/item-buffs.cjs');
function setup(){
 const packets=[],ws={ready:true,role:{id:100001,name:'BuffTest',party:1,head:10,level:10,sex:0,scene:20001,x:45,y:96,points:[0,0,100,0]}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(_,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},clients:new Set([ws]),save:()=>{},world:{observers:()=>[ws]}});
 game.init(ws.role);ws.entity={id:ws.role.id,scene:20001,x:45,y:96,peer:ws};
 const use=(id,count=1,claimed=id)=>{
  let it=ws.role.inventory.slots.find(it=>it.id===id);
  if(!it){it={slot:102+ws.role.inventory.slots.length,id,count:3};ws.role.inventory.slots.push(it);}
  game.handle(ws,260,new Writer().i32(claimed).i16(it.slot).i32(count).bytes());return it;
 };
 const sheet=()=>{game.sheet(ws);const b=packets.filter(p=>p.id===380).at(-1).b;return {hp:b.readInt32BE(22),mp:b.readInt32BE(26),pp:b.readInt32BE(30),atk:b.readInt32BE(34),def:b.readInt32BE(38),crit:b.readInt32BE(42),dodge:b.readInt32BE(46)};};
 return {ws,game,packets,use,sheet};
}
test('original combat consumables apply actual attributes, one item once, private timed UI and no resource refill',()=>{
 const {ws,game,packets,use,sheet}=setup();
 try{
  const base=sheet();ws.role.combat.hp=400;ws.role.combat.mp=200;ws.role.combat.mpAt=Date.now();ws.role.combat.pp=30;
  for(const id of [2018,2019,2020,2021])assert.equal(use(id).count,2);
  const actual=sheet();assert.deepEqual(actual,{hp:Math.floor(base.hp*1.1),mp:Math.floor(base.mp*1.1),pp:base.pp+50,atk:Math.floor(base.atk*1.1),def:Math.floor(base.def*1.1),crit:Math.floor(base.crit*1.1),dodge:Math.floor(base.dodge*1.05)});
  assert.equal(ws.role.combat.hp,400);assert.equal(ws.role.combat.mp,200);assert.equal(ws.role.combat.pp,30);
  const it=use(2018),until=ws.role.combat.effects[2018].until;assert.equal(it.count,2);assert.equal(ws.role.combat.effects[2018].until,until);
  use(2018,2);use(2018,1,2020);assert.equal(it.count,2);
  assert.equal(packets.filter(p=>p.id===611).length,4);
  for(const p of packets.filter(p=>p.id===611)){assert.equal(p.b[16],5);assert.equal(p.b[17],0);}
  ws.role.combat.hp=actual.hp;ws.role.combat.mp=actual.mp;ws.role.combat.pp=actual.pp;
  for(const id of [2018,2019,2020,2021])game.effects.remove(ws.entity,id);
  assert.deepEqual(sheet(),base);assert.equal(ws.role.combat.hp,base.hp);assert.equal(ws.role.combat.mp,base.mp);assert.equal(ws.role.combat.pp,base.pp);
 }finally{game.effects.close();}
});
test('EXP pill persists absolute deadline and expires without extending on reconnect',()=>{
 const {ws,game,use}=setup();try{
  const before=Date.now(),it=use(1101);assert.equal(it.count,2);
  const until=ws.role.combat.effects[1101].until;
  assert.ok(until>=before+3600000&&until<=Date.now()+3600000);
  const restored=JSON.parse(JSON.stringify(ws.role));assert.equal(buffs.expMultiplier(restored,until-1),2);assert.equal(buffs.expMultiplier(restored,until),1);
  assert.equal(buffs.modify(restored,{atk:50,def:10,hp:1000,mp:500,pp:100,crit:100,dodge:100},until).atk,50);
  use(1101);assert.equal(it.count,2);assert.equal(ws.role.combat.effects[1101].until,until);
 }finally{game.effects.close();}
});
test('invalid/dead/offline use never consumes items',()=>{
 const {ws,game,use}=setup();try{
  const it=use(2018,0);assert.equal(it.count,3);use(2018,-1);use(2018,999);use(2018,1,2020);assert.equal(it.count,3);
  ws.role.combat.hp=0;use(2018);assert.equal(it.count,3);
  ws.role.combat.hp=100;ws.ready=false;use(2018);assert.equal(it.count,3);
 }finally{game.effects.close();}
});
test('EXP x2 multiplies a real monster reward without multiplying copper',()=>{
 const {World}=require('../src/world/world.cjs'),{CollisionMaps}=require('../src/map/collision.cjs');
 const scene=require('../../resolved-data/scene/20001.json'),scenes=new Map([[scene.id,scene]]);
 const world=new World({enter:()=>{},leave:()=>{}}),collision=new CollisionMaps(scenes,'resolved-data/map');
 const ws={ready:true,role:{id:100001,level:10,exp:0,party:1,head:10,scene:20001,x:85,y:92}};
 const game=require('../src/gameplay/gameplay.cjs')({send:()=>{},clients:new Set([ws]),world,collision,scenes,save:()=>{}});
 try{
  game.init(ws.role);game.dummy(ws);
  const mob=[...world.instance(20001).entities.values()].find(e=>e.actor.exp);
  ws.entity={id:ws.role.id,scene:20001,x:mob.x,y:mob.y,peer:ws};ws.role.x=mob.x;ws.role.y=mob.y;world.add(ws.entity);
  const it={slot:102,id:1101,count:1};ws.role.inventory.slots.push(it);
  game.handle(ws,260,new Writer().i32(1101).i16(102).i32(1).bytes());
  const copper=ws.role.copper;mob.actor.hp=1;
  game.handle(ws,6,new Writer().u32(mob.id).bytes());
  assert.equal(mob.actor.hp,0);assert.equal(ws.role.exp,mob.actor.exp*2);assert.equal(ws.role.copper,copper+mob.actor.copper);
 }finally{game.effects.close();game.jump.close();}
});
test('recovery pills start timed pulses and do not charge for full resource or PK use',()=>{
 const {ws,game,use}=setup();try{
  const hp=use(2014);assert.equal(hp.count,3); // Full HP by default.
  ws.role.combat.hp=100;use(2014);assert.equal(hp.count,2);
  const e=ws.role.combat.effects[2014];assert.equal(e.tickMs,1000);assert.equal(e.duration,10000);assert.equal(e.resource,'hp');assert.equal(e.recovery,3);
  use(2014);assert.equal(hp.count,2);
  ws.role.combat.mp=10;ws.role.combat.mpAt=Date.now();ws.role.combat.pvpUntil=Date.now()+10000;
  const mp=use(2015);assert.equal(mp.count,3);assert.ok(!ws.role.combat.effects[2015]);
 }finally{game.effects.close();}
});
test('three recovery pills pulse real gameplay resources and publish client HP/MP/PP updates',()=>{
 const {ws,game,use,packets,sheet}=setup();ws.readyState=1;
 try{
  const max=sheet();Object.assign(ws.role.combat,{hp:100,mp:10,pp:0,mpAt:Date.now()});
  for(const id of [2014,2015,2016])use(id);
  for(const id of [2014,2015,2016]){const e=ws.role.combat.effects[id];e.pulsedAt-=1000;game.effects.pulse(ws.entity,e);}
  assert.equal(ws.role.combat.hp,max.hp);assert.equal(ws.role.combat.mp,max.mp);assert.equal(ws.role.combat.pp,max.pp);
  assert.equal(packets.filter(p=>p.id===113).at(-1).b.readInt32BE(18),max.hp);
  assert.equal(packets.filter(p=>p.id===212).at(-1).b.readInt32BE(),max.mp);
  assert.equal(packets.filter(p=>p.id===821).at(-1).b.readInt32BE(1),max.pp);
 }finally{game.effects.close();}
});
test('auto uses all three configured resources without a target and never duplicates active pills',()=>{
 const {ws,game}=setup();ws.readyState=1;
 try{
  Object.assign(ws.role.combat,{hp:100,mp:10,pp:0,mpAt:Date.now()});
  ws.role.inventory.slots=[2014,2015,2016].map((id,i)=>({slot:100+i,id,count:3}));
  ws.role.autoConfig={...require('../src/gameplay/auto.cjs').defaults(),isSupplyHP:1,isSupplyMP:1,isSupplySP:1,hpCount:80,mpCount:80,spCount:80,hpType:2,mpType:2,spType:2};
  ws.auto={scene:20001,deadline:Date.now()+60000,next:0,x:45,y:96,cursor:0};
  game.auto.tick(ws);
  assert.deepEqual(ws.role.inventory.slots.map(it=>it.count),[2,2,2]);
  ws.auto.next=0;game.auto.tick(ws);assert.deepEqual(ws.role.inventory.slots.map(it=>it.count),[2,2,2]);
  for(const id of [2014,2015,2016])assert.ok(ws.role.combat.effects[id]);
 }finally{game.effects.close();}
});
test('instant mana potion sends the resource update used by the HUD',()=>{
 const {ws,game,use,packets}=setup();try{
  ws.role.combat.mp=10;ws.role.combat.mpAt=Date.now();use(900002);
  assert.equal(ws.role.combat.mp,160);
  assert.equal(packets.filter(p=>p.id===212).at(-1).b.readInt32BE(),160);
 }finally{game.effects.close();}
});
