const {test}=require('node:test'),assert=require('node:assert/strict');
const {passiveStats,drainAmount}=require('../src/combat/skill-stats.cjs');
const {Writer}=require('../src/network/codec.cjs');
test('passive contributions follow all seven client-described increments and reject invalid levels',()=>{
 const role={known:{53001:{level:2},53002:{level:3},53003:{level:4},53004:{level:5},53005:{level:5},53006:{level:6},53007:{level:5}}};
 assert.deepEqual(passiveStats(role),{hp:24,mp:18,pp:4,atk:20,def:14,dodge:24,crit:6});
 assert.equal(passiveStats({known:{53001:{level:-1},53002:{level:'10'}}}).hp,0);
});
test('life drain uses actual removed HP, applies resistance and cannot exceed damage',()=>{
 assert.equal(drainAmount({known:{52001:{level:10}}},{},150),75);
 assert.equal(drainAmount({known:{52001:{level:100}}},{},2),2);
 assert.equal(drainAmount({known:{52001:{level:1}}},{known:{53016:{level:10}}},1000),0);
 assert.equal(drainAmount({known:{}},{},1000),0);
});
test('gameplay sheet includes passive HP/MP and Info retains qi; life drain really restores HP',()=>{
 const packets=[],world={observers:()=>[],instance:()=>({entities:new Map()}),add:()=>{}};
 const ws={ready:true,role:{id:100001,party:1,head:10,level:50,scene:20001,x:90,y:94,known:{53001:{level:2},53002:{level:3},52001:{level:10,slot:1}}}};
 const game=require('../src/gameplay/gameplay.cjs')({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},save:()=>{},world,clients:new Set([ws])});
 try{
  game.init(ws.role);game.sheet(ws);assert.equal(packets.find(p=>p.id===380).b.readInt32BE(22),2984);
  const info=packets.find(p=>p.id===1210).b;assert.equal(info.readInt32BE(10),1000);assert.equal(info.readInt32BE(14),1000000);assert.equal(info.readInt32BE(22),1008);
  game.dummy(ws);ws.role.combat.hp=500;
  const cast=Buffer.alloc(8);cast.writeInt32BE(52001);cast.writeUInt32BE(500001,4);game.handle(ws,200,cast);
  assert.equal(ws.role.combat.hp,697);
 }finally{game.effects.close();}
});
