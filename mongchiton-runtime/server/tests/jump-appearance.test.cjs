const {test}=require('node:test'),assert=require('node:assert/strict');const {flags}=require('../src/movement/jump-appearance.cjs');
test('jump cosmetic entitlement separates second-jump skill from seal ownership and expiry',()=>{
 const r={known:{58007:{level:1}},langbaSeals:{footUntil:2000,mountUntil:3000}};
 assert.equal(flags(r,{now:1000}),3);assert.equal(flags(r,{now:2000}),2);assert.equal(flags(r,{now:3000}),0);
 assert.equal(flags({known:{}},{now:1000,learnedFx:true}),0);
 assert.equal(flags({known:{58007:{level:1}}},{now:1000,learnedFx:true}),0);
 assert.equal(flags({known:{58007:{level:1}}},{now:1000,learnedFx:false}),0);
 assert.equal(flags(r,{now:1000}),flags(JSON.parse(JSON.stringify(r)),{now:1000}));
});
test('original seals consume once, extend only their own 3-day deadline and serialize exact client state',()=>{
 const {use,writeState,validity}=require('../src/movement/jump-appearance.cjs'),{Writer}=require('../src/network/codec.cjs');let saved=0,changed=0;
 const ws={ready:true,entity:{},role:{known:{58007:{level:1}}}},foot={id:990403,count:2},mount={id:990404,count:1};const options={now:1000,save:()=>saved++,changed:()=>changed++};
 assert.equal(use(ws,foot,1,options),true);assert.equal(foot.count,1);assert.equal(ws.role.langbaSeals.footUntil,1000+validity);assert.equal(flags(ws.role,{now:1000}),1);
 use(ws,foot,1,{...options,now:2000});assert.equal(ws.role.langbaSeals.footUntil,1000+2*validity);use(ws,mount,1,options);assert.equal(flags(ws.role,{now:1000}),3);assert.equal(saved,3);assert.equal(changed,3);
 const w=new Writer();writeState(w,ws.role,1000);const b=w.bytes();assert.equal(b.length,17);assert.equal(b[0],1);assert.equal(b.readUInt32BE(1),2*validity/1000);assert.equal(b.readInt32BE(5),24010);assert.equal(b.readUInt32BE(9),validity/1000);assert.equal(b.readInt32BE(13),21012);
});
test('unlearned, offline, empty and bulk seal attempts do not consume or grant appearance',()=>{
 const {use}=require('../src/movement/jump-appearance.cjs');
 for(const kind of ['unknown','offline','empty','bulk']){const ws={ready:kind!=='offline',entity:{},role:{known:kind==='unknown'?{}:{58007:{level:1}}}},item={id:990403,count:kind==='empty'?0:2},before=item.count;use(ws,item,kind==='bulk'?2:1,{now:1000});assert.equal(item.count,before);assert.equal(ws.role.langbaSeals,undefined);}
});
test('appearance uses the client LOOK_LANGBA=53 slot, not body-disguise slot54',()=>{
 const {entries}=require('../src/gameplay/appearance.cjs');const r={known:{58007:{level:1}},langbaSeals:{footUntil:Date.now()+60000},look:[{kind:54,avatar:123}]};
 assert.ok(entries(r).some(e=>e.kind===53&&e.avatar===1));assert.ok(entries(r).some(e=>e.kind===54&&e.avatar===123));r.langbaSeals.footUntil=0;assert.equal(entries(r).some(e=>e.kind===53),false);
});
