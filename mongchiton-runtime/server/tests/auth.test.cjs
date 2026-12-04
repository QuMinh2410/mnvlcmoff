const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { createPortal } = require('../src/auth/portal.cjs');
const A = require('../src/auth/accounts.cjs');
const { Sessions } = require('../src/session/sessions.cjs');
const { encodeLiteral } = require('../src/auth/client-strings.cjs');

function portalFixture(roles = []) {
  const db = { roles, accounts: {} };
  const stores = {
    sessions: new Sessions(60000, 100, { tokenLength: 32 }),
    remember: new Sessions(60000, 100, { tokenLength: 64 }),
    tickets: new Sessions(60000, 100, { tokenLength: 69 }),
  };
  const server = { id: 1000, name: 'Local', http: '', ws: '/ws' };
  const portal = createPortal({ accounts: new A.JsonAccounts(() => db, () => {}), server, roles: () => db.roles, ...stores });
  const call = (route, body = {}, { method = 'POST', token, ip = '1.2.3.4', origin } = {}) => portal.handle(route, method, body, token, ip, origin);
  return { db, stores, call };
}

test('passwords are salted scrypt hashes and verify only the right password', async () => {
  const h1 = await A.hashPassword('correct horse'), h2 = await A.hashPassword('correct horse');
  assert.match(h1, /^scrypt\$16384\$8\$1\$/);
  assert.notEqual(h1, h2);
  assert.equal(await A.verifyPassword('correct horse', h1), true);
  assert.equal(await A.verifyPassword('wrong horse', h1), false);
  assert.equal(await A.verifyPassword('x', 'garbage'), false);
});

test('register validates names and passwords and refuses names that own characters', async () => {
  const { db, call } = portalFixture([{ id: 1, account: 'legacy01', name: 'Old' }]);
  assert.equal((await call('register', { account: 'ab', password: 'longenough' })).status, 400);
  assert.equal((await call('register', { account: 'Không dấu', password: 'longenough' })).status, 400);
  assert.equal((await call('register', { account: 'hero_01', password: 'short' })).status, 400);   // 5 characters
  assert.equal(A.validPassword('abcde'), false, 'the minimum is 6 characters');
  assert.equal(A.validPassword('abcdef'), true, 'exactly 6 characters is accepted');
  assert.equal((await call('register', { account: 'hero_01', password: 'myhero_01pass' })).status, 400);
  assert.equal((await call('register', { account: 'legacy01', password: 'longenough' })).status, 409);
  const ok = await call('register', { account: 'Hero_01', password: 'longenough' });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.account, { name: 'hero_01' });
  assert.match(db.accounts.hero_01.passwordHash, /^scrypt\$/);
  assert.equal(JSON.stringify(db.accounts).includes('longenough'), false);
  assert.equal((await call('register', { account: 'hero_01', password: 'otherpass1' })).status, 409);
});

test('login, remembered login, servers, single-use ticket and logout', async () => {
  const { db, stores, call } = portalFixture();
  assert.equal((await call('register', { account: 'hero_01', password: 'longenough' })).status, 200);
  db.roles.push({ id: 7, account: 'hero_01', name: 'Hero', level: 3, party: 2 });
  assert.equal((await call('login', { account: 'hero_01', password: 'wrongpass' })).status, 401);
  assert.equal((await call('login', { account: 'nobody', password: 'longenough' })).status, 401);
  const login = await call('login', { account: 'HERO_01', password: 'longenough', remember: true });
  assert.equal(login.status, 200);
  assert.match(login.body.session, /^[0-9a-f]{32}$/);
  assert.match(login.body.remember.token, /^[0-9a-f]{64}$/);
  assert.ok(login.body.remember.expires * 1000 > Date.now());

  const saved = await call('login', { account: 'hero_01', token: login.body.remember.token });
  assert.equal(saved.status, 200);
  assert.deepEqual((await call('login', { account: 'other', token: login.body.remember.token })).body.forget, true);

  assert.equal((await call('servers', {}, { method: 'GET' })).status, 401);
  const servers = await call('servers', {}, { method: 'GET', token: login.body.session });
  assert.deepEqual(servers.body.servers[0].roles, [{ id: 7, name: 'Hero', level: 3, party: 2 }]);

  const ticket = await call('ticket', { server: 1000 }, { token: login.body.session });
  assert.match(ticket.body.ticket, /^v1\.[0-9a-f]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.equal(ticket.body.ticket.length, 69);
  assert.equal((await call('resolve', { ticket: ticket.body.ticket }, { origin: 'http://game.test' })).status, 200);
  assert.equal(await stores.tickets.take(ticket.body.ticket), 'hero_01');
  assert.equal(await stores.tickets.take(ticket.body.ticket), undefined);
  assert.equal((await call('ticket', { server: 999 }, { token: login.body.session })).status, 404);

  await call('forget', { token: login.body.remember.token });
  assert.equal((await call('login', { account: 'hero_01', token: login.body.remember.token })).status, 401);
  await call('logout', {}, { token: login.body.session });
  assert.equal((await call('servers', {}, { method: 'GET', token: login.body.session })).status, 401);
});

test('repeated wrong passwords lock the account for that IP with Retry-After', async () => {
  const { call } = portalFixture();
  await call('register', { account: 'hero_01', password: 'longenough' });
  for (let i = 0; i < 10; i++) assert.equal((await call('login', { account: 'hero_01', password: 'wrong' + i })).status, 401);
  const locked = await call('login', { account: 'hero_01', password: 'longenough' });
  assert.equal(locked.status, 429);
  assert.ok(locked.retryAfter > 0);
  assert.match(locked.body.error, /tạm khóa/);
  assert.equal((await call('login', { account: 'hero_01', password: 'longenough' }, { ip: '5.6.7.8' })).status, 200);
});

test('legacy accounts without a password cannot log in or be re-registered', async () => {
  const { call } = portalFixture([{ id: 1, account: 'legacy01', name: 'Old' }]);
  const res = await call('login', { account: 'legacy01', password: 'anything1' });
  assert.equal(res.status, 401);
  assert.match(res.body.error, /chưa đặt mật khẩu/);
});

test('register link literal matches the obfuscated client string table', async () => {
  const file = path.join(__dirname, '../../client/cdn-mct.tepaylink.vn/h5/v/7c1bebf98598/src/chunk-75BPVTPC.js');
  const source = await fs.readFile(file, 'utf8');
  assert.ok(source.includes("'" + encodeLiteral('https://id.tpl.vn/register?utm_source=MCT') + "'"));
});

test('HTTP: register page, portal flow, ticket redeem, name-only login refused', { timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mct-auth-')), port = 32183;
  const child = spawn(process.execPath, ['server/index.cjs'], {
    env: { ...process.env, OPEN_LOGIN: '', MYSQL_URL: '', REDIS_URL: '', PORT: String(port), STATE_FILE: path.join(dir, 'state.json') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  const post = async (route, body, token) => {
    const res = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base + '/healthz'); break; } catch { await new Promise(r => setTimeout(r, 50)); } }
    const page = await fetch(base + '/dang-ky/');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.match(await page.text(), /Đăng ký tài khoản/);
    assert.equal((await fetch(base + '/dang-ky', { redirect: 'manual' })).status, 301);
    assert.equal((await (await fetch(base + '/vlcm.client.json')).json()).api, '/lapi');
    const chunk = await (await fetch(base + '/cdn/v/7c1bebf98598/src/chunk-75BPVTPC.js')).text();
    assert.ok(chunk.includes(encodeLiteral('/dang-ky/')));

    assert.equal((await post('/api/login', { account: 'sneaky' })).status, 401);
    assert.equal((await post('/lapi/register', { account: 'player_one', password: 'longenough' })).status, 200);
    const login = await post('/lapi/login', { account: 'player_one', password: 'longenough' });
    assert.equal(login.status, 200);
    const servers = await fetch(base + '/lapi/servers', { headers: { authorization: 'Bearer ' + login.body.session } });
    assert.equal(servers.status, 200);
    assert.equal((await servers.json()).servers[0].page, `http://127.0.0.1:${port}/choi/`);
    const { body: { ticket, server } } = await post('/lapi/ticket', { server: 1000 }, login.body.session);
    assert.equal(server.http, `http://127.0.0.1:${port}`);
    const resolved = await post('/lapi/resolve', { ticket });
    assert.equal(resolved.body.server.http, `http://127.0.0.1:${port}`);
    const game = await post('/api/login', { ticket });
    assert.equal(game.status, 200);
    assert.equal(game.body.account, 'player_one');
    assert.match(game.body.token, /^[0-9a-f]{48}$/);
    assert.equal((await post('/api/login', { ticket })).status, 401);
    const role = await post('/api/role/create', { token: game.body.token, name: 'P1', party: 1, head: 10 });
    assert.equal(role.body.role.account, 'player_one');
  } finally {
    const exit = once(child, 'exit'); child.kill('SIGTERM'); await exit;
    await fs.rm(dir, { recursive: true, force: true });
  }
});
