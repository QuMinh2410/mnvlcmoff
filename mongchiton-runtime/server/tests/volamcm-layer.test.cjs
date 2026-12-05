const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const {once}=require('node:events');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto');
const {WebSocket}=require('ws');
const tasks=require('../src/gameplay/tasks.cjs');
const FIXTURE=path.join(__dirname,'fixtures/volamcm-licensed');
const withLayer=(dir,fn)=>{const old=process.env.VOLAMCM_LICENSED_DIR;process.env.VOLAMCM_LICENSED_DIR=dir;try{return fn();}finally{if(old===undefined)delete process.env.VOLAMCM_LICENSED_DIR;else process.env.VOLAMCM_LICENSED_DIR=old;}};

// The always-on catalog is server/data/tasks.json (original 4010 + authored local chain/dailies) with
// the committed publisher layer appended beneath it; the volamcm layer, when present, appends last.
const baseThenPublisher=()=>[...require('../data/tasks.json').map(d=>d.id),...require('../../resolved-data/publisher/tasks.json').map(d=>d.id)];

test('without the licensed directory the catalog is the original plus the committed publisher layer',()=>{
 const empty=fs.mkdtempSync(path.join(os.tmpdir(),'vlcm-none-'));
 try{
  const ids=withLayer(path.join(empty,'absent'),()=>tasks.loadCatalog()).map(d=>d.id);
  assert.deepEqual(ids,baseThenPublisher());
 }finally{fs.rmSync(empty,{recursive:true,force:true});}
});

test('the volamcm layer adds quests under the original and publisher ones and drops broken chains',()=>{
 // Precedence original > publisher > volamcm: the licensed layer appends its own ids beneath both.
 const defs=withLayer(FIXTURE,()=>tasks.loadCatalog());
 assert.deepEqual(defs.map(d=>d.id),[...baseThenPublisher(),880001,880002]);
 assert.equal(defs[0].name,'Tỉnh Mộng','original 4010 wins the id');
 assert.doesNotThrow(()=>tasks.validate(defs));
 const t=withLayer(FIXTURE,()=>tasks({send(){},save(){},scenes:new Map(),reward(){},onChange(){},inventory:{grant:()=>false,snapshot(){}}}));
 assert.deepEqual(t.definitions.map(d=>d.id),[...baseThenPublisher(),880001,880002]);
});

test('the quest importer converts resolvable quests and refuses unresolved ones with reasons',()=>{
 const {convert,serverContext,summarize}=require('../scripts/volamcm-import-tasks.cjs');
 const rows=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/volamcm-task-input.json'),'utf8')).tasks;
 const {tasks:out,skipped}=convert(rows,serverContext(),'volamcm:fixture');
 assert.deepEqual(out.map(d=>d.id),[870001,870002]);
 assert.ok(out.every(d=>d.source==='volamcm:fixture'));
 assert.doesNotThrow(()=>tasks.validate([...require('../data/tasks.json'),...out]));
 const why=Object.fromEntries(skipped.map(s=>[s.id,s.reasons.join(' | ')]));
 for(const part of ['acceptNpc: npc 99999 not in scene 20001','endNpc: scene 29999 not in server','monster 99999 not spawned in scene 20001','item 77777776 not in catalog','reward item 77777777 not in catalog','npc 99998 not in scene 20001'])assert.ok(why[870003].includes(part),part);
 assert.equal(why[870004],'premise 870003 skipped');
 assert.equal(why[4010],'id belongs to an original quest');
 assert.match(why[undefined],/unknown row format/);
 assert.ok(summarize(skipped).length>0);
});

test('extractor formats: VPK1 entries, FNV-1a path hashes and the signed pointer',async()=>{
 const {readVpk,hashHex,verifyPointer}=require('../scripts/volamcm-extract.cjs');
 // FNV-1a 64 of the empty string is the offset basis.
 assert.equal(hashHex(''),'cbf29ce484222325');
 const files=[['a.json',Buffer.from('{"x":1}'),0],['b.bin',zlib.gzipSync(Buffer.from('hello')),1]].map(([p,d,f])=>({h:BigInt('0x'+hashHex(p)),d,f})).sort((a,b)=>a.h<b.h?-1:1);
 const head=Buffer.alloc(12+20*files.length);head.write('VPK1');head.writeUInt32LE(files.length,4);head.writeUInt32LE(head.length,8);
 let off=head.length;files.forEach((e,i)=>{const c=12+i*20;head.writeBigUInt64LE(e.h,c);head.writeUInt32LE(off,c+8);head.writeUInt32LE(e.d.length,c+12);head.writeUInt32LE(e.f,c+16);off+=e.d.length;});
 const out=readVpk(Buffer.concat([head,...files.map(e=>e.d)]));
 assert.deepEqual(out.map(e=>e.data.toString()).sort(),['hello','{"x":1}']);
 assert.throws(()=>readVpk(Buffer.from('VPK2\0\0\0\0\0\0\0\0')),/magic/);
 const {publicKey,privateKey}=await crypto.webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
 const pointer={schema:1,channel:'prod',seq:5,version:'v20260101-00000000',manifest:'m/x.json',manifestSha256:'x',issuedAt:'2026-01-01T00:00:00.000Z',disabled:false};
 const canon=Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(pointer).sort(([a],[b])=>a<b?-1:1))));
 const sig=Buffer.from(await crypto.webcrypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},privateKey,canon)).toString('base64');
 const raw=Buffer.from(await crypto.webcrypto.subtle.exportKey('raw',publicKey)).toString('base64');
 assert.equal(await verifyPointer({...pointer,sig},raw),true);
 assert.equal(await verifyPointer({...pointer,seq:6,sig},raw),false);
});

function frame(id,body){const b=Buffer.alloc(6+body.length);b.writeUInt16BE(b.length);b.writeInt32BE(id,2);body.copy(b,6);return b;}
test('the server starts with the fixture layer and offers its quest to a new character',{timeout:30000},async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'vlcm-layer-')),port=42010;
 const child=spawn(process.execPath,['server/index.cjs'],{env:{...process.env,OPEN_LOGIN:'1',MYSQL_URL:'',REDIS_URL:'',PORT:String(port),STATE_FILE:path.join(dir,'state.json'),VOLAMCM_LICENSED_DIR:FIXTURE},stdio:['ignore','pipe','pipe']});
 let ws;
 try{
  await once(child.stdout,'data');
  assert.equal((await fetch(`http://127.0.0.1:${port}/healthz`)).status,200);
  const api=async(route,body)=>(await fetch(`http://127.0.0.1:${port}/api/${route}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
  const {token}=await api('login',{account:'vlcmlayer'});const {role}=await api('role/create',{token,name:'vlcmlayer',party:1,head:10});
  ws=new WebSocket(`ws://127.0.0.1:${port}/ws`);await once(ws,'open');const messages=[];ws.on('message',b=>messages.push(b));
  const hello=Buffer.alloc(8+Buffer.byteLength(token));hello.writeUInt16BE(3);hello.writeUInt16BE(Buffer.byteLength(token),2);hello.write(token,4);hello.writeInt32BE(role.id,4+Buffer.byteLength(token));ws.send(frame(1,hello));
  const until=async fn=>{for(let i=0;i<300;i++){if(fn())return;await new Promise(r=>setTimeout(r,20));}throw Error('timed out');};
  await until(()=>messages.some(b=>b.readInt32BE(2)===102));
  const ready=Buffer.alloc(4);ready.writeInt32BE(20001);ws.send(frame(2,ready));ws.send(frame(307,Buffer.alloc(0)));
  const infos=()=>messages.filter(b=>b.readInt32BE(2)===321).map(b=>b.readInt32BE(6));
  await until(()=>infos().includes(880001));
  assert.ok(!infos().includes(880002),'chained quest waits for its premise');
 }finally{ws?.close();if(child.exitCode===null){const e=once(child,'exit');child.kill();await e;}fs.rmSync(dir,{recursive:true,force:true});}
});
