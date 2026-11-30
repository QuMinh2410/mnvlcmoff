const {test}=require('node:test'),assert=require('node:assert/strict');
const {Writer}=require('../src/network/codec.cjs');
const create=require('../src/gameplay/social.cjs');
const body=fn=>{const w=new Writer();fn?.(w);return w.bytes();};
test('team invitations require consent, leader controls membership, and logout clears team',()=>{
 const a={ready:true,role:{id:1,name:'A',level:1,scene:1,x:1,y:1}},b={ready:true,role:{id:2,name:'B',level:1,scene:1,x:1,y:1}};
 const packets=[],s=create({send:(p,id,fn)=>packets.push({p,id,b:body(fn)}),clients:new Set([a,b]),roles:()=>[a.role,b.role],save:()=>{},scenes:new Map(),stats:()=>({hp:100})});
 s.handle(a,421,body(w=>w.u8(1).str('B')));assert.equal(packets.find(p=>p.id===437).p,b);
 s.handle(b,422,body(w=>w.u8(1).i32(999)));s.info(b);assert.equal(packets.at(-1).b.readInt32BE(4),-1);
 s.handle(b,422,body(w=>w.u8(1).i32(1)));s.info(b);assert.equal(packets.at(-1).b.readInt32BE(4),1);
 s.handle(b,425,body(w=>w.i32(1)));s.info(a);assert.equal(packets.at(-1).b.readInt32BE(4),1);
 s.handle(a,426,body(w=>w.i32(2)));s.logout(a);s.info(a);assert.equal(packets.at(-1).b.readInt32BE(4),-1);
 assert.throws(()=>s.handle(b,430,Buffer.alloc(1)),/length/);
});
test('friend acceptance persists both sides and paginated lists use client wire format',()=>{
 const a={ready:true,role:{id:1,name:'A',level:1}},b={ready:true,role:{id:2,name:'B',level:2}},packets=[];
 let saves=0;const s=create({send:(p,id,fn)=>packets.push({p,id,b:body(fn)}),clients:new Set([a,b]),roles:()=>[a.role,b.role],save:()=>saves++,scenes:new Map(),stats:()=>({hp:100})});
 s.handle(a,392,body(w=>w.u8(0).str('B')));assert.equal(packets.at(-1).id,405);
 s.handle(b,394,body(w=>w.u32(1).u8(1)));assert.deepEqual(a.role.friends,[2]);assert.deepEqual(b.role.friends,[1]);assert.equal(saves,1);
 s.handle(a,407,body(w=>w.u8(0).u8(1).u32(123).u16(0).u8(30).str('')));const p=packets.at(-1);assert.equal(p.id,414);assert.equal(p.b.readUInt32BE(1),123);assert.equal(p.b.readUInt16BE(8),1);
 s.handle(a,393,body(w=>w.u8(0).u32(2)));assert.deepEqual(a.role.friends,[]);
});
