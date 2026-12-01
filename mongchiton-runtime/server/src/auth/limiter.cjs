// Fixed-window attempt counter used against password guessing and registration spam.
class Limiter {
  constructor({ limit, windowMs, now = Date.now, max = 50000 }) { Object.assign(this, { limit, windowMs, now, max }); this.entries = new Map(); }
  entry(key) {
    const now = this.now();
    let e = this.entries.get(key);
    if (!e || e.reset <= now) {
      if (this.entries.size >= this.max) for (const [k, v] of this.entries) if (v.reset <= now) this.entries.delete(k);
      e = { count: 0, reset: now + this.windowMs };
      if (this.entries.size < this.max) this.entries.set(key, e);
    }
    return e;
  }
  // Seconds until the key may try again, or 0 when allowed.
  blocked(key) { const e = this.entry(key); return e.count >= this.limit ? Math.ceil((e.reset - this.now()) / 1000) : 0; }
  hit(key) { this.entry(key).count++; }
  clear(key) { this.entries.delete(key); }
}
module.exports = { Limiter };
