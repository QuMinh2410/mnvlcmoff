const {test}=require('node:test'),assert=require('node:assert/strict');const {World}=require('../src/world/world.cjs');const {Writer}=require('../src/network/codec.cjs');
test('three learned guild palms remove real shared HP, broadcast hit and reject duplicate/unlearned casts',()=>{
 const packets=[],world=new World({enter:()=>{},leave:()=>{}}),ws={ready:true,role:{id:100001,party:1,head:10,level:100,scene:20001,x:90,y:94,known:Object.fromEntries([88001,88002,88003].map(id=>[id,{level:100,slot:0}]))}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},save:()=>{},world,clients:new Set([ws])});try{game.init(ws.role);ws.entity={id:100001,scene:20001,x:90,y:94,peer:ws};world.add(ws.entity);game.dummy(ws);const actor=world.instance(20001).entities.get(500001).actor;
 for(const id of [88001,88002,88003]){ws.role.combat.castUntil=0;ws.role.combat.cooldowns={};packets.length=0;const before=actor.hp,b=Buffer.alloc(8);b.writeInt32BE(id);b.writeUInt32BE(actor.id,4);game.handle(ws,200,b);assert.ok(actor.hp<before);const hit=packets.find(p=>p.id===109);assert.ok(hit);assert.equal(hit.b.readInt32BE(17),id);const after=actor.hp;game.handle(ws,200,b);assert.equal(actor.hp,after);}
 }finally{game.effects.close();game.jump.close();}
});
test('guild utility attacks retain HP damage alongside statuses; other utility casts retain no-damage semantics',()=>{
 const packets=[],world=new World({enter:()=>{},leave:()=>{}}),ids=[53019,53021,53023,53025,52002],ws={ready:true,role:{id:100001,party:1,head:10,level:100,scene:20001,x:90,y:94,known:Object.fromEntries(ids.map(id=>[id,{level:100,slot:0}]))}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},save:()=>{},world,clients:new Set([ws])});try{game.init(ws.role);ws.entity={id:100001,scene:20001,x:90,y:94,peer:ws};world.add(ws.entity);game.dummy(ws);game.runtime.random=()=>0;const entity=world.instance(20001).entities.get(500001),actor=entity.actor;
 for(const id of ids){ws.role.combat.castUntil=0;ws.role.combat.cooldowns={};packets.length=0;const before=actor.hp,b=Buffer.alloc(8);b.writeInt32BE(id);b.writeUInt32BE(actor.id,4);game.handle(ws,200,b);assert.equal(game.effects.has(entity,id),true);if(id===52002)assert.equal(actor.hp,before);else{assert.ok(actor.hp<before);assert.ok(packets.some(p=>p.id===109));}}
 // Proc resistance suppresses status, never the base guild attack damage.
 game.effects.remove(entity,53019);game.runtime.random=()=>.999;ws.role.known[53019].level=1;ws.role.combat.castUntil=0;ws.role.combat.cooldowns={};const before=actor.hp,b=Buffer.alloc(8);b.writeInt32BE(53019);b.writeUInt32BE(actor.id,4);game.handle(ws,200,b);assert.ok(actor.hp<before);assert.equal(game.effects.has(entity,53019),false);
 }finally{game.effects.close();game.jump.close();}
});
