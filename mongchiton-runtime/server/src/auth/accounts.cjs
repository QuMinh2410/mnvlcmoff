// Player accounts: name rules, scrypt password hashing and two stores (JSON state / MySQL).
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const NAME = /^[a-z0-9_]{4,32}$/;
const PASSWORD_MIN = 6, PASSWORD_MAX = 128;
const PARAMS = { N: 16384, r: 8, p: 1 };

const normalizeName = name => typeof name === 'string' ? name.trim().toLowerCase() : '';
const validName = name => NAME.test(name);
const validPassword = pw => typeof pw === 'string' && pw.length >= PASSWORD_MIN && pw.length <= PASSWORD_MAX;

async function derive(password, salt, { N, r, p }) {
  return scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 128 * N * r * 2 });
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16), key = await derive(password, salt, PARAMS);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}
async function verifyPassword(password, stored) {
  const parts = typeof stored === 'string' ? stored.split('$') : [];
  if (parts.length !== 6 || parts[0] !== 'scrypt' || typeof password !== 'string') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every(Number.isSafeInteger) || N > 1 << 20) return false;
  const expected = Buffer.from(parts[5], 'base64');
  const actual = await derive(password, Buffer.from(parts[4], 'base64'), { N, r, p });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
// Verifying against a throwaway hash keeps "no such account" as slow as "wrong password".
let dummy;
async function burn(password) { dummy ||= hashPassword('dummy-password'); await verifyPassword(String(password || ''), await dummy); }

class JsonAccounts {
  constructor(db, save) { this.db = db; this.save = save; }
  table() { return this.db().accounts ||= {}; }
  async get(name) { return this.table()[name]; }
  async create(record) {
    const table = this.table();
    if (table[record.name]) return false;
    table[record.name] = { ...record, createdAt: new Date().toISOString() };
    this.save();
    return true;
  }
  async setPassword(name, passwordHash) {
    const table = this.table();
    table[name] = { ...(table[name] || { name, createdAt: new Date().toISOString() }), passwordHash };
    this.save();
  }
  async setLocked(name, locked) {
    const table = this.table();
    const row = table[name] || { name, createdAt: new Date().toISOString() };
    table[name] = { ...row, lockedAt: locked ? new Date().toISOString() : null };
    this.save();
  }
  async touch(name) { const a = this.table()[name]; if (a) { a.lastLoginAt = new Date().toISOString(); this.save(); } }
}

class MysqlAccounts {
  constructor(pool) { this.pool = pool; }
  async get(name) {
    const [rows] = await this.pool.execute('SELECT name, password_hash, locked_at FROM accounts WHERE name = ?', [name]);
    return rows[0] && { name: rows[0].name, passwordHash: rows[0].password_hash, lockedAt: rows[0].locked_at };
  }
  async create({ name, passwordHash, createdIp }) {
    try {
      await this.pool.execute('INSERT INTO accounts (name, password_hash, created_ip) VALUES (?, ?, ?)', [name, passwordHash, createdIp || null]);
      return true;
    } catch (error) { if (error.code === 'ER_DUP_ENTRY') return false; throw error; }
  }
  async setPassword(name, passwordHash) {
    await this.pool.execute('INSERT INTO accounts (name, password_hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)', [name, passwordHash]);
  }
  async setLocked(name, locked) {
    await this.pool.execute('UPDATE accounts SET locked_at = ? WHERE name = ?', [locked ? new Date() : null, name]);
  }
  async touch(name) { await this.pool.execute('UPDATE accounts SET last_login_at = CURRENT_TIMESTAMP(3) WHERE name = ?', [name]); }
}

module.exports = { normalizeName, validName, validPassword, hashPassword, verifyPassword, burn, JsonAccounts, MysqlAccounts, PASSWORD_MIN, PASSWORD_MAX };
