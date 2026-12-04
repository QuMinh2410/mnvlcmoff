const {test}=require('node:test');const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const {once}=require('node:events');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');const {WebSocket}=require('ws');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function frame(id,body){const b=Buffer.alloc(6+body.length);b.writeUInt16BE(b.length);b.writeInt32BE(id,2);body.copy(b,6);return b;}
async function until(fn,ms=5000){for(let i=0;i<ms/10;i++){if(fn())return;await delay(10);}throw Error('Timed out waiting for packet');}
const id=b=>b.readInt32BE(2);

test('dungeon copies over the wire: private AOI per copy, re-login lands at the entrance',{timeout:30000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-inst-')),port=41500,state=path.join(dir,'state.json');let child;const sockets=[];
 const role=(n,account,x)=>({id:n,name:account,account,party:1,head:10,sex:0,body:158,level:100,scene:20002,x,y:69});
 await fs.writeFile(state,JSON.stringify({roles:[role(100001,'a',59),role(100002,'b',60)],next:100003}));
 const api=async(route,body)=>(await fetch(`http://127.0.0.1:${port}/api/${route}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
 async function connect(account,rid){
  const {token}=await api('login',{account});
  const ws=new WebSocket(`ws://127.0.0.1:${port}/ws`);sockets.push(ws);await once(ws,'open');const messages=[];ws.on('message',b=>messages.push(b));
  const hello=Buffer.alloc(8+Buffer.byteLength(token));hello.writeUInt16BE(3);hello.writeUInt16BE(Buffer.byteLength(token),2);hello.write(token,4);hello.writeInt32BE(rid,4+Buffer.byteLength(token));ws.send(frame(1,hello));
  return {ws,messages,rid};
 }
 async function ready(p,scene){
  await until(()=>p.messages.some(b=>id(b)===102&&b.readInt32BE(6)===scene));
  const r=Buffer.alloc(4);r.writeInt32BE(scene);p.ws.send(frame(2,r));
 }
 const enter=p=>{const b=Buffer.alloc(10);b.writeInt32BE(1656);b.writeInt32BE(20198,4);b[8]=1;p.ws.send(frame(651,b));};
 try{
  child=spawn(process.execPath,['server/index.cjs'],{env:{...process.env,OPEN_LOGIN:'1',MYSQL_URL:'',REDIS_URL:'',PORT:String(port),STATE_FILE:state,SAVE_INTERVAL_MS:'60000'},stdio:['ignore','pipe','pipe']});
  await once(child.stdout,'data');
  const a=await connect('a',100001),b=await connect('b',100002);
  await ready(a,20002);await ready(b,20002);
  await until(()=>a.messages.some(m=>id(m)===103&&m.readUInt32BE(8)===100002));
  const list=Buffer.alloc(4);list.writeInt32BE(1656);a.ws.send(frame(650,list));
  await until(()=>a.messages.some(m=>id(m)===670));
  a.messages.length=0;enter(a);await ready(a,20198);
  await until(()=>a.messages.some(m=>id(m)===675)&&a.messages.some(m=>id(m)===103));
  b.messages.length=0;enter(b);await ready(b,20198);
  await until(()=>b.messages.some(m=>id(m)===675)&&b.messages.some(m=>id(m)===103));
  await delay(200);
  assert.equal(a.messages.some(m=>id(m)===103&&m.readUInt32BE(8)===100002),false,'copies do not share players');
  assert.equal(b.messages.some(m=>id(m)===103&&m.readUInt32BE(8)===100001),false);
  const health=await (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
  assert.ok(health.instances>=2);
  a.ws.close();await once(a.ws,'close');await delay(100);
  const again=await connect('a',100001);
  await until(()=>again.messages.some(m=>id(m)===102));
  const enterScene=again.messages.find(m=>id(m)===102);
  assert.deepEqual([enterScene.readInt32BE(6),enterScene.readInt16BE(10),enterScene.readInt16BE(12)],[20002,59,69]);
 }finally{for(const ws of sockets)ws.terminate();if(child&&child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}await fs.rm(dir,{recursive:true,force:true});}
});

test('a new multi-floor chain (Tàng Kinh Các) enters over the wire: HUD, open gate, private copies, re-login at the entrance',{timeout:30000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-cang-')),port=42731,state=path.join(dir,'state.json');let child;const sockets=[];
 const role=(n,account,x)=>({id:n,name:account,account,party:1,head:10,sex:0,body:158,level:100,scene:20002,x,y:69});
 await fs.writeFile(state,JSON.stringify({roles:[role(100001,'a',59),role(100002,'b',60)],next:100003}));
 const api=async(route,body)=>(await fetch(`http://127.0.0.1:${port}/api/${route}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
 async function connect(account,rid){
  const {token}=await api('login',{account});
  const ws=new WebSocket(`ws://127.0.0.1:${port}/ws`);sockets.push(ws);await once(ws,'open');const messages=[];ws.on('message',b=>messages.push(b));
  const hello=Buffer.alloc(8+Buffer.byteLength(token));hello.writeUInt16BE(3);hello.writeUInt16BE(Buffer.byteLength(token),2);hello.write(token,4);hello.writeInt32BE(rid,4+Buffer.byteLength(token));ws.send(frame(1,hello));
  return {ws,messages,rid};
 }
 async function ready(p,scene){
  await until(()=>p.messages.some(b=>id(b)===102&&b.readInt32BE(6)===scene));
  const r=Buffer.alloc(4);r.writeInt32BE(scene);p.ws.send(frame(2,r));
 }
 // C651 enter: npcId 1656, mapId = first floor of Tàng Kinh Các (20231), mode 1 (thường).
 const enter=p=>{const b=Buffer.alloc(10);b.writeInt32BE(1656);b.writeInt32BE(20231,4);b[8]=1;p.ws.send(frame(651,b));};
 try{
  child=spawn(process.execPath,['server/index.cjs'],{env:{...process.env,OPEN_LOGIN:'1',MYSQL_URL:'',REDIS_URL:'',PORT:String(port),STATE_FILE:state,SAVE_INTERVAL_MS:'60000'},stdio:['ignore','pipe','pipe']});
  await once(child.stdout,'data');
  const a=await connect('a',100001),b=await connect('b',100002);
  await ready(a,20002);await ready(b,20002);
  a.messages.length=0;enter(a);await ready(a,20231);
  // HUD (S675) names instance 115; the data-less first floor opens its gate at once (S678 flag 1).
  await until(()=>a.messages.some(m=>id(m)===675)&&a.messages.some(m=>id(m)===678));
  const hud=a.messages.find(m=>id(m)===675);assert.equal(hud.readInt32BE(6),115,'HUD is Tàng Kinh Các');
  const gate=a.messages.filter(m=>id(m)===678).at(-1);assert.equal(gate.at(-1),1,'first gate open (no monsters)');
  // A second player gets a private copy: enter and confirm they never see each other.
  b.messages.length=0;enter(b);await ready(b,20231);
  await until(()=>b.messages.some(m=>id(m)===675));
  await delay(150);
  assert.equal(a.messages.some(m=>id(m)===103&&m.readUInt32BE(8)===100002),false,'copies isolated');
  assert.equal(b.messages.some(m=>id(m)===103&&m.readUInt32BE(8)===100001),false);
  const health=await (await fetch(`http://127.0.0.1:${port}/healthz`)).json();
  assert.ok(health.instances>=2,'two private copies live');
  // Disconnect inside the copy; the saved role wakes up back at the Tương Dương entrance (re-login handling).
  a.ws.close();await once(a.ws,'close');await delay(100);
  const again=await connect('a',100001);
  await until(()=>again.messages.some(m=>id(m)===102));
  const enterScene=again.messages.find(m=>id(m)===102);
  assert.deepEqual([enterScene.readInt32BE(6),enterScene.readInt16BE(10),enterScene.readInt16BE(12)],[20002,59,69],'re-login at the entrance, not inside');
 }finally{for(const ws of sockets)ws.terminate();if(child&&child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}await fs.rm(dir,{recursive:true,force:true});}
});
