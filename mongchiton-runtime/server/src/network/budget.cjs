class Budget {
  constructor(rate, capacity, now = performance.now()) { this.rate = rate; this.capacity = capacity; this.tokens = capacity; this.at = now; }
  take(count, now = performance.now()) {
    this.tokens = Math.min(this.capacity, this.tokens + (now - this.at) * this.rate / 1000);
    this.at = now;
    if (count > this.tokens) return false;
    this.tokens -= count; return true;
  }
}
module.exports = { Budget };
