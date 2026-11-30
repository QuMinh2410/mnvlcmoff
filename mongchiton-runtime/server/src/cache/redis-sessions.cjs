const { createClient } = require('redis');
const crypto = require('node:crypto');
class RedisSessions {
  constructor(client, ttl, prefix) { this.client=client; this.ttl=ttl; this.prefix=prefix; }
  static async connect(url, ttl, prefix='mct:session:') {
    const client=createClient({url,disableOfflineQueue:true,socket:{connectTimeout:3000,reconnectStrategy:retries=>Math.min(2000,100*(retries+1))}});
    client.on('error',()=>console.error('redis session unavailable'));
    const timer=setTimeout(()=>client.destroy(),5000);timer.unref();
    try {await client.connect();return new RedisSessions(client,ttl,prefix);} catch {throw Error('Redis startup failed');} finally {clearTimeout(timer);}
  }
  key(token) { return this.prefix+crypto.createHash('sha256').update(token).digest('hex'); }
  async set(token, account) { await this.client.set(this.key(token),account,{PX:this.ttl}); }
  async get(token) { if(typeof token!=='string'||token.length!==48)return; return (await this.client.get(this.key(token))) ?? undefined; }
  async expiresAt(token) { return Date.now() + Math.max(0, await this.client.pTTL(this.key(token))); }
  async close() { this.client.destroy(); }
}
module.exports={RedisSessions};
