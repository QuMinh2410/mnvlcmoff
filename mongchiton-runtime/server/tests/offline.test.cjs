const {test}=require('node:test');const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');const {once}=require('node:events');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
// The server is started with a preload that replaces global fetch: every outbound request is
// recorded and answered 404 locally, so the test itself never touches the network.
const SPY=`const fs=require('fs');globalThis.fetch=async(u)=>{fs.appendFileSync(process.env.FETCH_LOG,String(u)+'\\n');return new Response('',{status:404});};`;
async function serve(dir,port,extra){
 const child=spawn(process.execPath,['--require',path.join(dir,'spy.cjs'),'server/index.cjs'],{env:{...process.env,MYSQL_URL:'',REDIS_URL:'',OFFLINE:'',PORT:String(port),STATE_FILE:path.join(dir,'state-'+port+'.json'),FETCH_LOG:path.join(dir,'fetch-'+port+'.log'),CDN_MISS_LOG:path.join(dir,'misses-'+port+'.json'),...extra},stdio:['ignore','pipe','pipe']});
 await once(child.stdout,'data');return child;
}
const missing='/cdn/rese/1/zz/offline-test-does-not-exist.vres';
test('OFFLINE=1 answers a missing CDN file with 404 and makes no outbound request',{timeout:20000},async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'mct-offline-'));await fs.writeFile(path.join(dir,'spy.cjs'),SPY);const kids=[];
 try{
  const off=await serve(dir,41000,{OFFLINE:'1'});kids.push(off);
  let out='';off.stdout.on('data',d=>out+=d);
  const r=await fetch(`http://127.0.0.1:41000${missing}`);assert.equal(r.status,404);
  const ok=await fetch('http://127.0.0.1:41000/cdn/res/data/sound/sound.tse');assert.equal(ok.status,200);
  await new Promise(r=>setTimeout(r,100));
  assert.match(out,/MISS \/cdn\/rese\/1\/zz\/offline-test-does-not-exist\.vres/);
  await assert.rejects(fs.readFile(path.join(dir,'fetch-41000.log')),{code:'ENOENT'});
  // Default behaviour is unchanged: the same miss goes to the original CDN once.
  kids.push(await serve(dir,41001,{}));
  assert.equal((await fetch(`http://127.0.0.1:41001${missing}`)).status,404);
  assert.equal((await fs.readFile(path.join(dir,'fetch-41001.log'),'utf8')).trim(),'https://cdn-mct.tepaylink.vn/h5/rese/1/zz/offline-test-does-not-exist.vres');
 }finally{for(const c of kids)if(c.exitCode===null){const e=once(c,'exit');c.kill();await e;}await fs.rm(dir,{recursive:true,force:true});}
});
