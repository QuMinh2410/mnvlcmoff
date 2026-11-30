const {test}=require('node:test'),assert=require('node:assert/strict');
const {createCombo,WINDOW_MS}=require('../src/gameplay/pve-combo.cjs');
const {Writer}=require('../src/network/codec.cjs');
test('PVE combo wire includes count, timer and victims; chains, expires, resets on scene/death',()=>{
 let time=1000;const packets=[];
 const combo=createCombo({now:()=>time,send:(ws,id,fn)=>{const w=new Writer();fn(w);packets.push({ws,id,b:w.bytes()});}});
 const a={role:{scene:20001,combat:{hp:100}}},b={role:{scene:20001}};
 combo.kill(a,123);let p=packets.at(-1);assert.equal(p.id,0x94c);assert.equal(p.b.length,19);
 assert.equal(p.b.readUInt32BE(),1);assert.equal(p.b.readUInt32BE(5),WINDOW_MS);assert.equal(p.b.readUInt32BE(9),WINDOW_MS);assert.deepEqual([...p.b.subarray(13,15)],[1,1]);assert.equal(p.b.readUInt32BE(15),123);
 time+=9000;combo.kill(a,124);assert.equal(a.pveCombo.count,2);assert.equal(a.role.pveBestCombo,2);
 combo.kill(b,125);assert.equal(b.pveCombo.count,1);assert.equal(a.pveCombo.count,2);
 time+=WINDOW_MS;combo.tick(a);assert.equal(a.pveCombo,undefined);p=packets.at(-1);assert.equal(p.b.length,15);assert.equal(p.b.readUInt32BE(),0);assert.equal(p.b.readUInt32BE(9),0);
 combo.kill(a,126);assert.equal(a.pveCombo.count,1);assert.equal(a.role.pveBestCombo,2);
 a.role.scene=20003;combo.tick(a);assert.equal(a.pveCombo,undefined);
 combo.kill(a,127);a.role.combat.hp=0;combo.tick(a);assert.equal(a.pveCombo,undefined);
});

test('real kills count once for the killer; dummy/guards do not count; DOT kills also count',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const {World}=require('../src/world/world.cjs');const world=new World({enter:()=>{},leave:()=>{}}),packets=[];
 const ws={ready:true,role:{id:1,level:10,party:1,scene:20001,x:90,y:94}},other={ready:true,role:{id:2,scene:20001}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({peer,id,b:w.bytes()});},world,clients:new Set([ws,other]),save:()=>{}});
 try{
  game.init(ws.role);ws.entity={id:1,peer:ws,scene:20001,x:90,y:94};world.add(ws.entity);game.dummy(ws);
  const e=world.instance(20001).entities.get(500001),d=e.actor,cmd=Buffer.alloc(4);cmd.writeUInt32BE(d.id);
  d.hp=d.maxHp=1;game.handle(ws,6,cmd);assert.equal(ws.pveCombo,undefined,'training dummy is excluded');
  t.mock.timers.tick(5000);d.exp=10;d.copper=1;ws.role.combat.castUntil=0;ws.role.combat.cooldowns={};
  game.handle(ws,6,cmd);assert.equal(ws.pveCombo.count,1);game.handle(ws,6,cmd);assert.equal(ws.pveCombo.count,1);
  assert.equal(packets.filter(p=>p.id===0x94c&&p.peer===other).length,0);
  t.mock.timers.tick(5000);let clock=1000,callbacks=[];
  game.effects.now=()=>clock;game.effects.schedule=fn=>{callbacks.push(fn);return 1};game.effects.cancel=()=>{};
  game.effects.apply(e,{id:53012,icon:1,name:'Poison',desc:'',duration:2000,tickMs:1000,perSecond:1,sourceId:1});
  clock+=1000;callbacks.at(-1)();assert.equal(d.hp,0);assert.equal(ws.pveCombo.count,2,'poison kill uses same authoritative death handler');
  t.mock.timers.tick(5000);d.cfgId=1000;d.hp=d.maxHp=100000;
  ws.pveCombo={count:9,scene:20001,until:Date.now()+WINDOW_MS};
  ws.role.combat.castUntil=0;ws.role.combat.cooldowns={};
  game.handle(ws,6,cmd);
  assert.equal(d.hp,0,'the tenth-kill finisher applies to actual combat damage');
  assert.equal(ws.pveCombo.count,10);

 }finally{game.effects.close();game.jump.close();}
});

test('tenth combo finishes normal mobs, excludes bosses and clears aura on expiry',()=>{
 let time=1000,changes=0;const combo=createCombo({now:()=>time,send(){},changed(){changes++;}});
 const ws={role:{scene:20001,combat:{hp:100}}};
 const mob={cfgId:1000,exp:10,hp:10000};
 for(let n=0;n<9;n++)combo.kill(ws,n+1);
 assert.equal(ws.pveCombo.count,9);assert.equal(changes,1);
 assert.equal(combo.damage(ws,mob,25),10000);
 assert.equal(combo.damage(ws,{...mob,boss:true},25),25);
 assert.equal(combo.damage(ws,{...mob,cfgId:2456},25),25);
 assert.equal(combo.damage(ws,{...mob,cfgId:0},25),25);
 assert.equal(combo.damage(ws,mob,0),0);
 combo.kill(ws,10);assert.equal(ws.pveCombo.count,10);
 assert.equal(combo.damage(ws,mob,25),25);
 time+=WINDOW_MS;combo.tick(ws);
 assert.equal(ws.role.pveComboUntil,undefined);assert.equal(changes,2);
 assert.equal(combo.damage(ws,mob,25),25);
});

test('combo ground aura preserves existing appearance and disappears after reset',()=>{
 const appearance=require('../src/gameplay/appearance.cjs');
 const r={pveComboUntil:Date.now()+10000};
 assert.deepEqual(appearance.entries(r).filter(e=>e.kind===6),[{kind:6,avatar:2882}]);
 r.look=[{kind:6,avatar:1234}];assert.deepEqual(appearance.entries(r).filter(e=>e.kind===6),[{kind:6,avatar:1234}]);
 delete r.look;delete r.pveComboUntil;assert.equal(appearance.entries(r).some(e=>e.kind===6),false);
});
