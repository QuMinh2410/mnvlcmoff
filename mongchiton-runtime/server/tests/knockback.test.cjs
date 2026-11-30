const {test}=require('node:test'),assert=require('node:assert/strict');const fs=require('node:fs');const {Grid}=require('../src/map/collision.cjs');const {World}=require('../src/world/world.cjs');const {Writer}=require('../src/network/codec.cjs');
test('knockback uses real VMAP, moves the shared entity, and subsequent casts use its new position',()=>{
 const grid=new Grid(fs.readFileSync('resolved-data/map/zhongnanshanxia.vmap')),packets=[];const world=new World({enter:()=>{},leave:()=>{}});
 const ws={ready:true,role:{id:100001,party:1,head:10,level:50,scene:20001,x:90,y:94,known:{51011:{level:1},53008:{level:50}}}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},clients:new Set([ws]),save:()=>{},world,collision:{canStep:(scene,x,y,nx,ny)=>grid.canStep(x,y,nx,ny)}});
 try{game.init(ws.role);ws.entity={id:100001,scene:20001,x:90,y:94,peer:ws};world.add(ws.entity);game.dummy(ws);game.runtime.random=()=>0;
 const dummy=world.instance(20001).entities.get(500001),cast=Buffer.alloc(8);cast.writeInt32BE(51011);cast.writeUInt32BE(500001,4);game.handle(ws,200,cast);
 assert.equal(dummy.x,92);assert.equal(dummy.actor.x,92);assert.ok(packets.some(p=>p.id===217&&p.b.readInt16BE(4)===92));
 const old=dummy.x;assert.equal(game.runtime.knock(ws.role,dummy,100),false);assert.equal(dummy.x,old);
 const target=[...world.nearby(20001,92,94)].find(e=>e.id===500001);assert.equal(target,dummy);
 }finally{game.effects.close();}
});
