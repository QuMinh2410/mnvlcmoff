const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Writer}=require('../src/network/codec.cjs');
test('inventory conserves stacks, validates use and survives serialization',()=>{
 const packets=[],ws={role:{combat:{hp:100,mp:50}}};let saves=0;
 const inv=require('../src/gameplay/inventory.cjs')({send:(_,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},save:()=>saves++,stats:()=>({hp:1000,mp:500}),mana:()=>ws.role.combat.mp,self:()=>{},sheet:()=>{}});
 const call=(id,fn)=>{const w=new Writer();fn?.(w);return inv.handle(ws,id,w.bytes());};
 inv.login(ws);assert.equal(packets.find(p=>p.id===241).b.readUInt16BE(2),2);
 call(263,w=>w.i16(100).i32(5));assert.equal(ws.role.inventory.slots.length,3);
 call(263,w=>w.i16(100).i32(-5));assert.equal(ws.role.inventory.slots.length,3);
 call(264);assert.equal(ws.role.inventory.slots[0].count,20);
 call(260,w=>w.i32(900002).i16(100).i32(1));assert.equal(ws.role.combat.hp,100);
 call(260,w=>w.i32(900001).i16(100).i32(2));assert.equal(ws.role.combat.hp,700);assert.equal(ws.role.inventory.slots[0].count,18);
 call(260,w=>w.i32(900001).i16(100).i32(2));assert.equal(ws.role.inventory.slots[0].count,18);
 ws.role=JSON.parse(JSON.stringify(ws.role));inv.init(ws.role);assert.equal(ws.role.inventory.slots[0].count,18);
 call(261,w=>w.i16(100).u8(2).i16(110));assert.ok(ws.role.inventory.slots.some(it=>it.slot===110));
 call(262,w=>w.i16(110));assert.equal(ws.role.inventory.slots.length,1);assert.ok(saves>0);
 assert.throws(()=>inv.handle(ws,260,Buffer.alloc(1)),/length/);
});

test('expansion unlocks slots, persists pages and stops at 300 slots',()=>{
 const ws={role:{}},packets=[];let saves=0;
 const inv=require('../src/gameplay/inventory.cjs')({send:(_,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},save:()=>saves++});
 inv.login(ws);
 const costs=packets.find(p=>p.id===1441).b;
 assert.equal(costs[0],9);assert.equal(costs.readInt32BE(6),0);
 const move=()=>new Writer().i16(100).u8(2).i16(130).bytes();
 inv.handle(ws,261,move());assert.equal(ws.role.inventory.slots[0].slot,100);
 assert.throws(()=>inv.handle(ws,265,Buffer.alloc(1)),/length/);
 inv.handle(ws,265,Buffer.alloc(0));assert.equal(ws.role.inventory.pages,2);
 inv.handle(ws,261,move());assert.equal(ws.role.inventory.slots[0].slot,130);
 ws.role=JSON.parse(JSON.stringify(ws.role));inv.init(ws.role);assert.equal(ws.role.inventory.pages,2);
 for(let i=0;i<15;i++)inv.handle(ws,265,Buffer.alloc(0));
 assert.equal(ws.role.inventory.pages,10);assert.equal(saves,10);
 assert.equal(packets.filter(p=>p.id===248).length,9);
});
