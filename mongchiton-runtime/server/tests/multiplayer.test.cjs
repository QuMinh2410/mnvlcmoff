const {test}=require('node:test');const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const {once}=require('node:events');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');const {WebSocket}=require('ws');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function frame(id,body){const b=Buffer.alloc(6+body.length);b.writeUInt16BE(b.length);b.writeInt32BE(id,2);body.copy(b,6);return b;}
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await delay(10);}throw Error('Timed out waiting for packet');}
// Windows has no catchable SIGTERM: child.kill() terminates without the graceful flush this test checks.
test('two sockets share entity/monster HP; shutdown flush survives restart',{timeout:15000,skip:process.platform==='win32'&&'needs POSIX SIGTERM'},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-multi-')),port=32181,state=path.join(dir,'state.json');let child;const sockets=[];
 const start=async()=>{child=spawn(process.execPath,['server/index.cjs'],{env:{...process.env,OPEN_LOGIN:"1",TRAINING_DUMMY:"1",MYSQL_URL:'',REDIS_URL:'',PORT:String(port),STATE_FILE:state,SAVE_INTERVAL_MS:'60000'},stdio:['ignore','pipe','pipe']});await once(child.stdout,'data');};
 const api=async(route,body)=>(await fetch(`http://127.0.0.1:${port}/api/${route}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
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
  // Repeated cast in the same cooldown must not deal damage twice.
  a.ws.send(frame(200,cast));await delay(30);
  assert.equal(b.messages.filter(p=>p.readInt32BE(2)===110).length,1);
  a.ws.close();await once(a.ws,'close');
  await until(()=>b.messages.some(p=>p.readInt32BE(2)===104&&p.readUInt32BE(8)===a.role.id));
  const exit=once(child,'exit');child.kill('SIGTERM');assert.equal((await exit)[0],0);
  const saved=JSON.parse(await fs.readFile(state));assert.equal(saved.roles.find(r=>r.id===a.role.id).x,88);
  await start();const login=await api('login',{account:'a'});assert.equal(login.roles[0].x,88);
 }finally{for(const ws of sockets)ws.terminate();if(child&&child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}await fs.rm(dir,{recursive:true,force:true});}
});
