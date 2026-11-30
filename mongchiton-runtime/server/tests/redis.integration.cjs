const {test}=require('node:test');const assert=require('node:assert/strict');const {RedisSessions}=require('../src/cache/redis-sessions.cjs');const crypto=require('node:crypto');
test('Redis sessions persist across adapters, expire and reject after disconnect',{skip:!process.env.REDIS_TEST_URL},async()=>{
 const prefix='mct:test:'+crypto.randomBytes(8).toString('hex')+':';
 const a=await RedisSessions.connect(process.env.REDIS_TEST_URL,150,prefix),b=await RedisSessions.connect(process.env.REDIS_TEST_URL,150,prefix);const token=crypto.randomBytes(24).toString('hex');
 try{await a.set(token,'alice');assert.equal(await b.get(token),'alice');assert.ok(await b.expiresAt(token)>Date.now());assert.equal(await b.get('bad'),undefined);await new Promise(r=>setTimeout(r,180));assert.equal(await a.get(token),undefined);await a.close();await assert.rejects(a.get(token));}
 finally{await a.close();await b.close();}
});
