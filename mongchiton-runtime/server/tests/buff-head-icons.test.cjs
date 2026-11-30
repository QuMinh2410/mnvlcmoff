const {test}=require('node:test'),assert=require('node:assert/strict');const {Effects}=require('../src/combat/effects.cjs');const {Writer}=require('../src/network/codec.cjs');
test('buff add and late AOI snapshot carry timer + overhead icon flags, icon ID and effect asset',()=>{
 const packets=[];const effects=new Effects({send:(peer,id,fn)=>{const w=new Writer();fn(w);packets.push({id,b:w.bytes()});},world:{observers:()=>['a']},now:()=>1000,schedule:()=>({unref(){}}),cancel:()=>{}});const entity={id:123,x:1,y:1};try{effects.apply(entity,{id:53010,icon:3151,effect:0,name:'Điểm Huyệt',desc:'test',status:1,duration:3000});const b=packets.find(p=>p.id===611).b;assert.equal(b.readInt32BE(8),3151);assert.equal(b[16]&3,3);assert.equal(b[17],1);effects.snapshot('late',entity);const snap=packets.find(p=>p.id===610).b;assert.equal(snap[19]&3,3);effects.remove(entity,53010);assert.ok(packets.some(p=>p.id===612));}finally{effects.close();}
});
test('beneficial self buffs appear in personal bar without an overhead icon; hostile states have both',()=>{
 const {displayFlags}=require('../src/combat/effects.cjs');
 for(const id of [52008,52009,58001,58002,6003,90001]){const flags=displayFlags({id});assert.equal(flags&4,4);assert.equal(flags&2,0);assert.equal(flags&1,1);}
 for(const id of [53010,53012,52002,53021,58006]){const flags=displayFlags({id});assert.equal(flags&4,4);assert.equal(flags&2,2);}
 // Old persisted buffs are corrected when serialized after reconnect, without rewriting durations.
 assert.equal(displayFlags({id:52008,flags:3}),5);
});
