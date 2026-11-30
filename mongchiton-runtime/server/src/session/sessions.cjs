class Sessions {
  constructor(ttl = 3600000, limit = 10000) { this.ttl = ttl; this.limit = limit; this.entries = new Map(); }
  set(token, account) {
    const now = Date.now();
    for (const [key, value] of this.entries) if (value.expires <= now) this.entries.delete(key);
    if (this.entries.size >= this.limit) throw Error('Session capacity');
    this.entries.set(token, { account, expires: now + this.ttl });
  }
  expiresAt(token) { return this.entries.get(token)?.expires || 0; }
  get(token) {
    const value = this.entries.get(token);
    if (!value) return;
    if (value.expires <= Date.now()) { this.entries.delete(token); return; }
    return value.account;
  }
}
module.exports = { Sessions };
