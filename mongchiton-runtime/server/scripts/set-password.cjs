// Set or reset an account password (also gives legacy name-only accounts a password).
// Usage: [MYSQL_URL=...] node server/scripts/set-password.cjs <account>   (password read from stdin)
//   echo -n 'secret' | node server/scripts/set-password.cjs <account>
// --allow-weak skips the registration password rules (admin-chosen defaults such as for legacy accounts).
// Without MYSQL_URL it edits STATE_FILE (default server/storage/state.json); stop the server first in JSON mode.
const fs = require('node:fs');
const path = require('node:path');
const A = require('../src/auth/accounts.cjs');
(async () => {
  const name = A.normalizeName(process.argv[2]);
  if (!A.validName(name)) throw Error('usage: set-password.cjs <account> (4-32 chars [a-z0-9_]); password on stdin');
  const password = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  const weakOk = process.argv.includes('--allow-weak');
  if (!password || password.length > A.PASSWORD_MAX || (!weakOk && !A.validPassword(password)))
    throw Error(`password must be ${A.PASSWORD_MIN}-${A.PASSWORD_MAX} characters (or pass --allow-weak)`);
  const hash = await A.hashPassword(password);
  if (process.env.MYSQL_URL) {
    const mysql = require('mysql2/promise');
    const pool = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 1 });
    try { await new A.MysqlAccounts(pool).setPassword(name, hash); } finally { await pool.end(); }
  } else {
    const file = process.env.STATE_FILE || path.join(__dirname, '../storage/state.json');
    const db = JSON.parse(fs.readFileSync(file, 'utf8'));
    await new A.JsonAccounts(() => db, () => {}).setPassword(name, hash);
    fs.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  console.log('Password set for', name);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
