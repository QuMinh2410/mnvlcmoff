const {test}=require('node:test');const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const {once}=require('node:events');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');const {WebSocket}=require('ws');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function frame(id,body){const b=Buffer.alloc(6+body.length);b.writeUInt16BE(b.length);b.writeInt32BE(id,2);body.copy(b,6);return b;}
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await delay(10);}throw Error('Timed out waiting for packet');}
test('airborne movement never snaps the camera',{timeout:10000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-multi-')),port=33000+Math.floor(Math.random()*10000),state=path.join(dir,'state.json');let child;const sockets=[];
 const start=async()=>{child=spawn(process.execPath,['server/index.cjs'],{env:{...process.env,OPEN_LOGIN:"1",TRAINING_DUMMY:"1",MYSQL_URL:'',REDIS_URL:'',PORT:String(port),STATE_FILE:state,SAVE_INTERVAL_MS:'60000'},stdio:['ignore','pipe','pipe']});await once(child.stdout,'data');};
 const api=async(route,body)=>(await fetch(`http://127.0.0.1:${port}/api/${route}`,{method:'POST',headers:{'content-type':'application/json','connection':'close'},body:JSON.stringify(body)})).json();
 try {
  await start();
  const peers=[];
  for(const account of ['a','b']){
   const {token}=await api('login',{account});const {role}=await api('role/create',{token,name:account,party:1,head:10});
   const ws=new WebSocket(`ws://127.0.0.1:${port}/ws`);sockets.push(ws);await once(ws,'open');const messages=[];ws.on('message',b=>messages.push(b));
   const hello=Buffer.alloc(8+Buffer.byteLength(token));hello.writeUInt16BE(3);hello.writeUInt16BE(Buffer.byteLength(token),2);hello.write(token,4);hello.writeInt32BE(role.id,4+Buffer.byteLength(token));ws.send(frame(1,hello));
   await until(()=>messages.some(b=>b.readInt32BE(2)===102));const ready=Buffer.alloc(4);ready.writeInt32BE(20001);ws.send(frame(2,ready));
   await until(()=>messages.some(b=>b.readInt32BE(2)===103));peers.push({ws,messages,role});
  }
  const [a,b]=peers;
  await until(()=>a.messages.some(p=>p.readInt32BE(2)===103&&p.readUInt32BE(8)===b.role.id));
  a.messages.length=0;b.messages.length=0;
  a.ws.send(frame(10061,Buffer.from([0,85,0,92,3,0x33,0x30,0])));
  await until(()=>b.messages.some(p=>p.readInt32BE(2)===105));
  const cast=Buffer.alloc(8);cast.writeInt32BE(51011);cast.writeUInt32BE(500001,4);a.ws.send(frame(200,cast));
  await until(()=>a.messages.some(p=>p.readInt32BE(2)===110)&&b.messages.some(p=>p.readInt32BE(2)===110));
  assert.deepEqual(a.messages.find(p=>p.readInt32BE(2)===110),b.messages.find(p=>p.readInt32BE(2)===110));
  // Stale walking and tile reports during a jump must not snap the camera,
  // move the shared entity or replace the authoritative landing destination.
  const jump=Buffer.alloc(10);jump.writeInt16BE(88);jump.writeInt16BE(92,2);jump.writeInt16BE(91,4);jump.writeInt16BE(94,6);jump[8]=1;
  a.messages.length=0;b.messages.length=0;a.ws.send(frame(819,jump));
  await until(()=>a.messages.some(p=>p.readInt32BE(2)===820));
  a.ws.send(frame(3,Buffer.from([0,89,0,93,0])));
  a.ws.send(frame(10061,Buffer.from([0,88,0,92,1,0x30,0])));
  a.ws.send(frame(10051,Buffer.from([0,89,0,93])));
  await delay(100);
  assert.equal(a.messages.some(p=>p.readInt32BE(2)===107),false,'no camera correction in flight');
  assert.equal(b.messages.some(p=>[105,106].includes(p.readInt32BE(2))),false,'no walk animation in flight');
  // Queue a route from the verified destination just before the server lands.
  const flight=a.messages.find(p=>p.readInt32BE(2)===820);
  const duration=flight.readUInt16BE(19);
  await delay(Math.max(0,duration-230));
  b.messages.length=0;
  a.ws.send(frame(10061,Buffer.from([0,91,0,94,1,0x30,0])));
  await until(()=>b.messages.some(p=>p.readInt32BE(2)===105));
  const walk=b.messages.find(p=>p.readInt32BE(2)===105);
  assert.equal(walk.readInt16BE(12),91);
  assert.equal(walk.readInt16BE(14),94);
  assert.equal(a.messages.some(p=>p.readInt32BE(2)===107),false);
 }finally{for(const ws of sockets)ws.terminate();if(child&&child.exitCode===null){const exit=once(child,'exit');child.kill('SIGKILL');await exit;}await fs.rm(dir,{recursive:true,force:true});}
});
