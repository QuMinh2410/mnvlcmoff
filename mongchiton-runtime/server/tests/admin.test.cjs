const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { WebSocket } = require('ws');
const { ACTIONS, AdminError } = require('../src/admin/actions.cjs');
const growth = require('../src/gameplay/mount-growth.cjs');

const TOKEN = 'admin-test-token-0123456789';
const delay = ms => new Promise(r => setTimeout(r, ms));

function role(extra = {}) {
  return {
    id: 1, name: 'A', account: 'a', party: 1, level: 10, exp: 0, free: 5, points: [10, 10, 10, 10], copper: 0,
    wallet: { gold: 0, locked: 0 }, zhenqi: { now: 0, max: 1000 }, known: {},
    inventory: { pages: 1, slots: [], cooldown: 0, originalCatalogVersion: 1 },
    mounts: { maxSlot: 2, rideId: 0, fightId: 0, nextId: 1, list: [] },
    ...extra,
  };
}
// Minimal stand-in for inventory.grant: one stack per call.
const grant = (r, id, count) => {
  for (let slot = 100; slot < 100 + r.inventory.pages * 30; slot++)
    if (!r.inventory.slots.some(it => it.slot === slot)) { r.inventory.slots.push({ slot, id, count }); return true; }
  return false;
};
const run = (name, r, body, ctx = {}) => ACTIONS[name].run(r, body, { roles: () => [r], grant, ...ctx });

test('admin basic: level recomputes potential points and validates every field', () => {
  const r = role();
  run('basic', r, { level: 20 });
  assert.equal(r.free, 10 + 5 * 19 - 40);
  assert.deepEqual(r.points, [10, 10, 10, 10]);
  run('basic', r, { level: 2 }); // 15 points cannot pay for the 40 spent
  assert.deepEqual(r.points, [0, 0, 0, 0]);
  assert.equal(r.free, 15);
  for (const body of [{ level: 0 }, { level: 201 }, { level: 1.5 }, { copper: -1 }, { gold: 1e13 }, { zhenqi: 1001 }, { name: '' }, { name: 'x'.repeat(25) }, {}])
    assert.throws(() => run('basic', role(), body), AdminError, JSON.stringify(body));
  const other = role({ id: 2, name: 'Taken' });
  assert.throws(() => ACTIONS.basic.run(role(), { name: 'taken' }, { roles: () => [other] }), /đã có nhân vật/);
  const ctx = { roles: () => [], grant };
  const renamed = role();
  ACTIONS.basic.run(renamed, { name: 'New Name' }, ctx);
  assert.equal(renamed.name, 'New Name');
  assert.equal(ctx.relogin, true);
});

test('admin basic: bag cannot shrink below occupied slots', () => {
  const r = role({ inventory: { pages: 3, slots: [{ slot: 165, id: 900001, count: 1 }] } });
  assert.throws(() => run('basic', r, { pages: 2 }), /thu nhỏ/);
  run('basic', r, { pages: 10 });
  assert.equal(r.inventory.pages, 10);
});

test('admin items: equip swaps the worn piece into the bag; non-gear cannot be worn', () => {
  const r = role();
  run('item-add', r, { itemId: 2001, equip: true });
  run('item-add', r, { itemId: 101999, equip: true });
  assert.deepEqual(r.inventory.slots.find(it => it.slot === 1), { slot: 1, id: 101999, count: 1 });
  assert.equal(r.inventory.slots.find(it => it.id === 2001).slot, 100);
  assert.throws(() => run('item-add', r, { itemId: 900001, equip: true }), /không mặc trực tiếp/);
  assert.throws(() => run('item-add', r, { itemId: 999999999 }), /danh mục/);
  assert.throws(() => run('item-add', r, { itemId: 900001, count: 10000 }), AdminError);
  run('item-add', r, { itemId: 900001, count: 5 });
  const potion = r.inventory.slots.find(it => it.id === 900001);
  run('item-remove', r, { slot: potion.slot, count: 2 });
  assert.equal(potion.count, 3);
  run('item-remove', r, { slot: potion.slot });
  assert.ok(!r.inventory.slots.some(it => it.id === 900001));
  assert.throws(() => run('item-remove', r, { slot: 150 }), /trống/);
});

test('admin items: a full bag refuses additions and equip swaps', () => {
  const r = role();
  for (let s = 100; s < 130; s++) r.inventory.slots.push({ slot: s, id: 900001, count: 99 });
  r.inventory.slots.push({ slot: 1, id: 2001, count: 1 });
  assert.throws(() => run('item-add', r, { itemId: 2011, equip: true }), /Túi đầy/);
  assert.throws(() => run('item-add', r, { itemId: 900002, count: 1 }), /không đủ chỗ/);
});

test('admin skills: whole sect, single skill, forget; other sects refused', () => {
  const r = role();
  run('skills', r, { level: 50 });
  const learned = Object.keys(r.known).length;
  assert.ok(learned > 10);
  assert.ok(Object.values(r.known).every(k => k.level === 50));
  const id = Number(Object.keys(r.known)[0]);
  run('skills', r, { skillId: id, level: 0 });
  assert.equal(r.known[id], undefined);
  const foreign = require('../data/skills.json').find(s => s.party === 2);
  assert.throws(() => run('skills', r, { skillId: foreign.id, level: 10 }), /không thuộc phái/);
});

test('admin mounts: add respects stable size, remove returns mount gear to the bag', () => {
  const r = role();
  run('mount-add', r, { horseId: 12662, max: true });
  run('mount-add', r, { horseId: 12101 });
  assert.equal(r.mounts.list[0].grade, growth.rules.maxGrade);
  assert.equal(r.mounts.list[1].grade, 1);
  assert.notEqual(r.mounts.list[0].id, r.mounts.list[1].id);
  assert.throws(() => run('mount-add', r, { horseId: 12101 }), /đầy/);
  assert.throws(() => run('mount-add', role(), { horseId: 1 }), /Không có thú/);
  r.mounts.list[0].gear = [{ slot: 21, id: 900021, count: 1 }];
  r.mounts.rideId = r.mounts.list[0].id;
  run('mount-remove', r, { mountId: r.mounts.list[0].id });
  assert.equal(r.mounts.list.length, 1);
  assert.equal(r.mounts.rideId, 0);
  assert.equal(r.inventory.slots.find(it => it.id === 900021).slot, 100);
});

async function startServer(port, env) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mct-admin-')), state = path.join(dir, 'state.json');
  const child = spawn(process.execPath, ['server/index.cjs'], {
    env: { ...process.env, OPEN_LOGIN: '1', MYSQL_URL: '', REDIS_URL: '', ADMIN_REMOTE: '', ADMIN_LOCAL: '', PORT: String(port), STATE_FILE: state, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await once(child.stdout, 'data');
  const stop = async () => { if (child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; } await fs.rm(dir, { recursive: true, force: true }); };
  return { child, state, stop };
}

test('admin panel is absent without ADMIN_TOKEN and with a short one', { timeout: 15000 }, async () => {
  for (const [port, token] of [[32191, ''], [32192, 'short']]) {
    const server = await startServer(port, { ADMIN_TOKEN: token });
    try {
      assert.equal((await fetch(`http://127.0.0.1:${port}/admin/`)).status, 404);
      assert.equal((await fetch(`http://127.0.0.1:${port}/admin-api/me`, { headers: { authorization: 'Bearer short' } })).status, 404);
    } finally { await server.stop(); }
  }
});

// Raw request, because fetch() does not let the caller choose the Host header.
function rawGet(port, route, headers) {
  return new Promise((resolve, reject) => {
    require('node:http').get({ host: '127.0.0.1', port, path: '/admin-api/' + route, headers }, res => {
      let data = ''; res.on('data', c => data += c); res.on('end', () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : null }));
    }).on('error', reject);
  });
}

test('ADMIN_LOCAL: no token on this machine, still guarded against other sites and remote clients', { timeout: 15000 }, async () => {
  const port = 32194, server = await startServer(port, { ADMIN_LOCAL: '1', ADMIN_TOKEN: '' });
  try {
    const ok = await rawGet(port, 'me', { host: `localhost:${port}`, 'x-vlcm-admin': '1' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.open, true);
    assert.equal((await rawGet(port, 'me', { host: `127.0.0.1:${port}`, 'x-vlcm-admin': '1' })).status, 200);
    assert.equal((await rawGet(port, 'me', { host: `localhost:${port}` })).status, 403); // no header: cross-site form/fetch
    assert.equal((await rawGet(port, 'me', { host: 'attacker.example', 'x-vlcm-admin': '1' })).status, 403); // DNS rebinding
    assert.equal((await rawGet(port, 'me', { host: `localhost:${port}`, 'x-vlcm-admin': '1', 'x-real-ip': '198.51.100.7' })).status, 403);

    const { token } = await (await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: 'local' }) })).json();
    const { role } = await (await fetch(`http://127.0.0.1:${port}/api/role/create`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, name: 'Local', party: 1, head: 10 }) })).json();
    const res = await fetch(`http://127.0.0.1:${port}/admin-api/roles/${role.id}/basic`, { method: 'POST', headers: { 'x-vlcm-admin': '1', 'content-type': 'application/json' }, body: JSON.stringify({ level: 15 }) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).role.level, 15);
  } finally { await server.stop(); }
  // Never without a token when remote access is allowed.
  const remote = await startServer(32195, { ADMIN_LOCAL: '1', ADMIN_REMOTE: '1', ADMIN_TOKEN: '' });
  try { assert.equal((await fetch('http://127.0.0.1:32195/admin/')).status, 404); }
  finally { await remote.stop(); }
});

test('admin HTTP: auth, loopback only, edits persist, online player refreshed or re-logged', { timeout: 20000 }, async () => {
  const port = 32193, base = `http://127.0.0.1:${port}`;
  const server = await startServer(port, { ADMIN_TOKEN: TOKEN });
  const sockets = [];
  const admin = async (route, body, headers = {}) => {
    const res = await fetch(`${base}/admin-api/${route}`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + TOKEN, 'x-vlcm-admin': '1', 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const api = async (route, body) => (await fetch(`${base}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    const page = await fetch(`${base}/admin/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal((await admin('me', null, { authorization: 'Bearer wrong-token-wrong-token' })).status, 401);
    assert.equal((await admin('me', null, { 'x-real-ip': '203.0.113.9' })).status, 403);
    assert.equal((await admin('me', null, { 'x-vlcm-admin': '' })).status, 403); // CSRF guard
    assert.equal((await admin('me', null, { authorization: '' })).status, 401);
    assert.equal((await admin('me')).body.open, false);
    const catalog = (await admin('catalog')).body;
    assert.ok(catalog.items.length > 50 && catalog.skills.length && catalog.mounts.length && catalog.scenes.length);

    const { token } = await api('login', { account: 'admintest' });
    const { role } = await api('role/create', { token, name: 'Admin Test', party: 1, head: 10 });
    assert.equal((await admin('roles?q=admin test')).body.roles[0].id, role.id);

    // Connect the player and enter the scene.
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws);
    await once(ws, 'open');
    const packets = []; ws.on('message', b => packets.push(b));
    const hello = Buffer.alloc(8 + token.length);
    hello.writeUInt16BE(3); hello.writeUInt16BE(token.length, 2); hello.write(token, 4); hello.writeInt32BE(role.id, 4 + token.length);
    const frame = (id, body) => { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; };
    ws.send(frame(1, hello));
    const until = async fn => { for (let i = 0; i < 200; i++) { if (fn()) return; await delay(10); } throw Error('timed out'); };
    await until(() => packets.some(p => p.readInt32BE(2) === 102));
    const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
    await until(() => packets.some(p => p.readInt32BE(2) === 103));
    assert.equal((await admin(`roles/${role.id}`)).body.role.online, true);

    // Live edit: the client receives its new level (S113) and bag (S241) without reconnecting.
    packets.length = 0;
    const level = await admin(`roles/${role.id}/basic`, { level: 42, copper: 5000 });
    assert.equal(level.status, 200, level.body.error);
    await until(() => packets.some(p => p.readInt32BE(2) === 113 && p.readUInt16BE(6) === 42));
    assert.equal((await admin(`roles/${role.id}/item-add`, { itemId: 900001, count: 7 })).status, 200);
    await until(() => packets.some(p => p.readInt32BE(2) === 241));
    assert.equal(ws.readyState, WebSocket.OPEN);

    // Structural edit: the player is sent back to log in again.
    const closed = once(ws, 'close');
    assert.equal((await admin(`roles/${role.id}/skills`, { level: 30 })).status, 200);
    const [code] = await closed;
    assert.equal(code, 4000);

    // Invalid input and unknown targets.
    assert.equal((await admin(`roles/${role.id}/basic`, { level: 500 })).status, 400);
    assert.equal((await admin(`roles/${role.id}/nope`, {})).status, 400);
    assert.equal((await admin('roles/999999')).status, 404);

    // Everything was flushed to the state file before each response.
    const saved = JSON.parse(await fs.readFile(server.state)).roles.find(r => r.id === role.id);
    assert.equal(saved.level, 42);
    assert.equal(saved.copper, 5000);
    assert.ok(saved.inventory.slots.some(it => it.id === 900001 && it.count >= 7));
    assert.ok(Object.values(saved.known).every(k => k.level === 30));
  } finally {
    for (const ws of sockets) ws.terminate();
    await server.stop();
  }
});
