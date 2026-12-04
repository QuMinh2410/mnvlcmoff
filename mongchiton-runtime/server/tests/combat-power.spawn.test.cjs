// Over-the-wire: spawn the real server, create two characters, and request the "Lực chiến" ranking
// board (combat-power List 501 -> 511) so the number flows through app.cjs -> ranking -> gameplay.power
// -> combat-power + the real stats(). Port in the 43400-43499 range.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { spawn } = require('node:child_process'); const { once } = require('node:events');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'); const { WebSocket } = require('ws');
const combatPower = require('../src/gameplay/combat-power.cjs');
const delay = ms => new Promise(r => setTimeout(r, ms));
function frame(id, body = Buffer.alloc(0)) { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; }
async function until(fn) { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await delay(10); } throw Error('Timed out waiting for packet'); }

function parse511(b) {
  let p = 6; // skip frame header (u16 len, i32 id)
  const u8 = () => b.readUInt8(p++);
  const i32 = () => { const v = b.readInt32BE(p); p += 4; return v; };
  const u32 = () => { const v = b.readUInt32BE(p); p += 4; return v; };
  const u16 = () => { const v = b.readUInt16BE(p); p += 2; return v; };
  const f64 = () => { const v = b.readDoubleBE(p); p += 8; return v; };
  const str = () => { const n = b.readUInt16BE(p); p += 2; const v = b.toString('utf8', p, p + n); p += n; return v; };
  const head = { type: u8(), scope: u8(), level: i32(), page: u8(), seq: u8(), ver: u32(), zero: u8(), pages: u8(), mine: u16() };
  const rows = [];
  for (let n = u8(); n > 0; n--) rows.push({ id: i32(), name: str(), value: f64(), rank: u16(), guild: str() });
  return { head, rows };
}

test('Lực chiến board returns combat power for the player and others over the wire', { timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mct-power-'));
  const port = 43431, state = path.join(dir, 'state.json');
  let child; const sockets = [];
  const start = async () => { child = spawn(process.execPath, ['server/index.cjs'], { env: { ...process.env,
    OPEN_LOGIN: '1', OFFLINE: '1', MYSQL_URL: '', REDIS_URL: '', PORT: String(port), STATE_FILE: state,
    SAVE_INTERVAL_MS: '60000', CDN_MISS_LOG: path.join(dir, 'miss.log') }, stdio: ['ignore', 'pipe', 'pipe'] });
    // Fail fast if the port is taken (a stale server from a previous aborted run): otherwise we would
    // silently talk to that instance. CLAUDE.md: rerun an EADDRINUSE/spawn-timeout failure before debugging.
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(([code]) => { throw Error('server exited early (code ' + code + '); rerun'); }),
    ]); };
  const api = async (route, body) => (await fetch(`http://127.0.0.1:${port}/api/${route}`, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const connect = async (account, name) => {
    const { token } = await api('login', { account });
    const { role } = await api('role/create', { token, name, party: 1, head: 10 });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws); await once(ws, 'open');
    const msgs = []; ws.on('message', b => msgs.push(b));
    const tl = Buffer.byteLength(token);
    const hello = Buffer.alloc(8 + tl); hello.writeUInt16BE(3); hello.writeUInt16BE(tl, 2); hello.write(token, 4); hello.writeInt32BE(role.id, 4 + tl);
    ws.send(frame(1, hello));
    await until(() => msgs.some(b => b.readInt32BE(2) === 102));
    const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
    await until(() => msgs.some(b => b.readInt32BE(2) === 103));
    return { ws, role, msgs };
  };
  try {
    await start();
    const a = await connect('powA', 'AnhHung');
    const b = await connect('powB', 'HiepKhach');

    // From A's socket, request the Lực chiến board (type 8).
    a.msgs.length = 0;
    const req = Buffer.alloc(10); req[0] = 8; req[2] = 1; // type=8, page=1, searchLen=0
    a.ws.send(frame(501, req));
    const { head, rows } = parse511(await until(() => a.msgs.find(m => m.readInt32BE(2) === 511)));

    assert.equal(head.type, 8);
    // The board ranks every role in the world: both real players plus any solo-play stand-ins.
    const byId = new Map(rows.map(r => [r.id, r]));
    assert.ok(byId.has(a.role.id), 'A sees its own power');
    assert.ok(byId.has(b.role.id), 'A also sees the other real player power (inspect)');
    for (const r of rows) assert.ok(r.value > 0, 'combat power is a real positive number');
    // A fresh level-1 character's stats are atk 50 / def 10 / hp 1000 / mp 500 / pp 100 / crit 0 /
    // dodge 0, so the wire number must equal the documented formula for exactly that.
    const expectedFresh = combatPower.compute({ level: 1 }, { atk: 50, def: 10, hp: 1000, mp: 500, pp: 100, crit: 0, dodge: 0 });
    assert.equal(byId.get(a.role.id).value, expectedFresh, 'fresh char power matches the formula');
    assert.equal(byId.get(b.role.id).value, expectedFresh, 'both fresh chars have equal power');
    // Ranks are a contiguous 1..N, and the requester is shown its own rank.
    assert.deepEqual(rows.map(r => r.rank).sort((x, y) => x - y), rows.map((_, i) => i + 1));
    assert.equal(head.mine, byId.get(a.role.id).rank, 'requester is shown its own rank');
  } finally {
    for (const ws of sockets) ws.terminate();
    if (child && child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
