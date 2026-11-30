const {test}=require('node:test'),assert=require('node:assert/strict');
const {World}=require('../src/world/world.cjs');const {Writer}=require('../src/network/codec.cjs');
function setup(){const packets=[];const world=new World({enter:()=>{},leave:()=>{}});const ws={ready:true,role:{id:100001,party:1,head:10,level:100,scene:20001,x:90,y:94,known:{52002:{level:100},51013:{level:1},53012:{level:50},58002:{level:1},58001:{level:1},53019:{level:100}}}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},save:()=>{},world,clients:new Set([ws])});game.init(ws.role);ws.entity={id:100001,scene:20001,x:90,y:94,peer:ws};world.add(ws.entity);game.dummy(ws);game.runtime.random=()=>0;return {game,ws,world,packets,dummy:world.instance(20001).entities.get(500001)};}
function cast(game,ws,id,target=500001){const b=Buffer.alloc(8);b.writeInt32BE(id);b.writeUInt32BE(target,4);game.handle(ws,200,b);}
test('utility casts change status without fake HP damage; silence blocks casts but not movement lock',()=>{
 const s=setup();try{const before=s.dummy.actor.hp;cast(s.game,s.ws,52002);assert.ok(s.game.effects.has(s.dummy,52002));assert.equal(s.dummy.actor.hp,before);assert.equal(s.packets.some(p=>p.id===109),false);
 s.game.runtime.emit(s.ws.role,s.ws.entity,52002);s.ws.role.combat.castUntil=0;s.ws.role.combat.cooldowns={};const count=s.packets.length;cast(s.game,s.ws,51013);assert.equal(s.packets.length,count);assert.equal(s.game.effects.blocked(s.ws.entity),false);
 }finally{s.game.effects.close();}
});
test('poison pulses update actual shared HP and late observers receive the same state',()=>{
 const s=setup();let time=1000,callbacks=[];s.game.effects.now=()=>time;s.game.effects.schedule=fn=>{callbacks.push(fn);return callbacks.length;};s.game.effects.cancel=()=>{};
 try{cast(s.game,s.ws,51013);assert.ok(s.game.effects.has(s.dummy,53012));const hp=s.dummy.actor.hp;time=2000;callbacks.at(-1)();assert.equal(hp-s.dummy.actor.hp,4000000);const last=s.packets.filter(p=>p.id===110).at(-1);assert.equal(last.b.readInt32BE(4),s.dummy.actor.hp);s.game.effects.snapshot(s.ws,s.dummy);assert.ok(s.packets.some(p=>p.id===610));
 }finally{s.game.effects.close();}
});
test('vitality never grants free HP, berserk requires the approved 1000 MP',()=>{
 const s=setup();try{s.ws.role.combat.hp=500;cast(s.game,s.ws,58002,100001);assert.equal(s.ws.role.combat.hp,500);const max=s.packets.filter(p=>p.id===113).at(-1).b.readInt32BE(22);assert.equal(max,6200);s.ws.role.combat.castUntil=0;s.ws.role.combat.mp=500;const mana=s.ws.role.combat.mp;cast(s.game,s.ws,58001,100001);assert.equal(s.ws.role.combat.mp,mana);assert.equal(s.ws.role.combat.buffs[58001],undefined);
 }finally{s.game.effects.close();}
});
