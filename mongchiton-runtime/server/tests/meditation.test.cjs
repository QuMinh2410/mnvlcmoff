const {test}=require('node:test'),assert=require('node:assert/strict');
const create=require('../src/gameplay/meditation.cjs');
const appearance=require('../src/gameplay/appearance.cjs');
test('C355 toggles authoritative sitting and syncs self and observers; restrictions and stop',()=>{
 const ws={ready:true,entity:{},role:{id:1}},other={};let allowed=true,stops=0;
 const packets=[];
 const meditation=create({send:(peer,id)=>packets.push({peer,id}),world:{observers:()=>[other]},auto:{stop:()=>stops++},allowed:()=>allowed,notice:()=>{}});
 assert.equal(meditation.handle(ws,354,Buffer.alloc(0)),false);
 assert.throws(()=>meditation.handle(ws,355,Buffer.alloc(1)),/length/);
 allowed=false;meditation.handle(ws,355,Buffer.alloc(0));assert.ok(!ws.role.meditating);
 allowed=true;meditation.handle(ws,355,Buffer.alloc(0));assert.equal(stops,1);
 assert.equal(ws.role.meditating,true);assert.equal(packets.length,2);
 assert.ok(appearance.entries(ws.role).some(e=>e.kind===7&&e.avatar>0));
 meditation.handle(ws,355,Buffer.alloc(0));assert.ok(!ws.role.meditating);
 assert.ok(!appearance.entries(ws.role).some(e=>e.kind===7));
 meditation.stop(ws);assert.equal(packets.length,4);
});
