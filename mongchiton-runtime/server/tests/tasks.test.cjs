const {test}=require('node:test'),assert=require('node:assert/strict');
const create=require('../src/gameplay/tasks.cjs'),{Writer}=require('../src/network/codec.cjs');
const npc={id:7,name:'NPC',sceneId:1,sceneName:'Map',x:10,y:10},base={id:100,type:1,name:'Fixture',level:5,canAbandon:true,acceptNpc:npc,endNpc:npc,objectives:[{kind:1,id:90,need:2,sceneId:1}],rewards:[],exp:50,copper:10};
const action=(npc,id)=>new Writer().i32(npc).i32(id).bytes();
function setup(definitions=[base]){const packets=[],ws={ready:true,role:{level:5,party:1,scene:1,x:10,y:10,copper:0}},t=create({definitions,send:(ws,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()})},save:()=>{},scenes:new Map([[1,{npcs:[npc]}]]),reward:(r,e,c)=>{r.exp=(r.exp||0)+e;r.copper+=c},onChange:()=>{},inventory:{grant:()=>false,snapshot:()=>{}}});return {t,ws,packets};}
test('tasks enforce level, range, sequence and objective map, reward exactly once and persist',()=>{
 const {t,ws}=setup([base,{...base,id:101,premise:100}]);
 t.login(ws);assert.equal(ws.role.tasks.active[100],undefined);
 ws.role.level=1;t.handle(ws,302,action(7,100));assert.equal(ws.role.tasks.active[100],undefined);
 ws.role.level=5;ws.role.x=100;t.handle(ws,302,action(7,100));assert.equal(ws.role.tasks.active[100],undefined);
 ws.role.x=10;t.handle(ws,302,action(7,101));assert.equal(ws.role.tasks.active[101],undefined);
 t.handle(ws,302,action(7,100));assert.ok(ws.role.tasks.active[100]);
 t.event(ws,1,90,2);assert.equal(ws.role.tasks.active[100].counts[0],0);
 t.event(ws,1,90,1);t.handle(ws,304,action(7,100));assert.equal(ws.role.copper,0);
 t.event(ws,1,90,1);t.handle(ws,304,action(7,100));assert.equal(ws.role.copper,10);assert.equal(ws.role.exp,50);
 t.handle(ws,304,action(7,100));assert.equal(ws.role.copper,10);
 t.handle(ws,302,action(7,101));assert.ok(ws.role.tasks.active[101]);
 const copy=JSON.parse(JSON.stringify(ws.role));assert.ok(copy.tasks.completed[100]);assert.ok(copy.tasks.active[101]);
 t.handle(ws,305,new Writer().i32(101).bytes());assert.equal(ws.role.tasks.active[101],undefined);
 assert.throws(()=>t.handle(ws,302,Buffer.alloc(0)),/length/);
});
test('task reward failure leaves turn-in items and task untouched',()=>{
 const {t,ws}=setup([{...base,objectives:[{kind:3,id:22,need:2}],rewards:[{id:33,count:1}]}]);
 ws.role.inventory={pages:1,slots:[{id:22,slot:100,count:2}]};t.handle(ws,302,action(7,100));t.handle(ws,304,action(7,100));
 assert.equal(ws.role.inventory.slots[0].count,2);assert.equal(ws.role.copper,0);assert.ok(ws.role.tasks.active[100]);
});
test('talk objective and mount objective read actual owned state',()=>{
 const {t,ws}=setup([{...base,objectives:[{kind:2,id:7,need:1},{kind:8,id:12111,need:1}]}]);
 t.handle(ws,302,action(7,100));t.handle(ws,303,action(7,100));assert.equal(ws.role.tasks.active[100].counts[0],1);
 t.handle(ws,304,action(7,100));assert.equal(ws.role.copper,0);
 ws.role.mounts={list:[{id:1,horseId:12111}]};t.handle(ws,304,action(7,100));assert.equal(ws.role.copper,10);
});
