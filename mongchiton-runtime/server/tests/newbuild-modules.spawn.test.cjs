// Spawning test for the newer-build 29ee050459b0 ADD-SAFE panels: open them over the wire and confirm
// the server answers with the decoded S packet. Proves the codec size table + gameplay dispatch are
// wired end to end. Port in the agent's 42900-42999 range. (Rerun on EADDRINUSE / spawn timeout.)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { WebSocket } = require('ws');
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function frame(id, body) { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; }
async function until(fn) { for (let i = 0; i < 200; i++) { if (fn()) return; await delay(10); } throw Error('Timed out waiting for packet'); }

test('open Bàn Quay (3180) and Hồn Hoàn (3160) over the wire -> S 3181 / 3161', { timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mct-newbuild-'));
  const port = 42931, state = path.join(dir, 'state.json');
  let child; const sockets = [];
  const start = async () => {
    child = spawn(process.execPath, ['server/index.cjs'], {
      env: { ...process.env, OPEN_LOGIN: '1', MYSQL_URL: '', REDIS_URL: '', PORT: String(port), STATE_FILE: state, SAVE_INTERVAL_MS: '60000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await once(child.stdout, 'data');
  };
  const api = async (route, body) => (await fetch(`http://127.0.0.1:${port}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  try {
    await start();
    const { token } = await api('login', { account: 'yp' });
    const { role } = await api('role/create', { token, name: 'yp', party: 1, head: 10 });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws); await once(ws, 'open');
    const messages = []; ws.on('message', (b) => messages.push(b));
    const hello = Buffer.alloc(8 + Buffer.byteLength(token));
    hello.writeUInt16BE(3); hello.writeUInt16BE(Buffer.byteLength(token), 2); hello.write(token, 4); hello.writeInt32BE(role.id, 4 + Buffer.byteLength(token));
    ws.send(frame(1, hello));
    await until(() => messages.some((b) => b.readInt32BE(2) === 102));
    const ready = Buffer.alloc(4); ready.writeInt32BE(role.scene || 20001); ws.send(frame(2, ready));
    await until(() => messages.some((b) => b.readInt32BE(2) === 103));

    // C 3180 Open (i32 -1) -> S 3181 Info with the 12-slot wheel.
    const open = Buffer.alloc(4); open.writeInt32BE(-1, 0); ws.send(frame(0xc6c, open));
    await until(() => messages.some((b) => b.readInt32BE(2) === 0xc6d));
    const info = messages.find((b) => b.readInt32BE(2) === 0xc6d).subarray(6);
    // i32(ignored) u8 waiting i32 o i32 ma u8 monCount
    assert.equal(info.readUInt8(13), require('../data/yuanpan.json').wheel.length, 'wheel slot count on the wire');

    // C 3160 Hồn Hoàn Open (empty) -> S 3161 State.
    ws.send(frame(0xc58, Buffer.alloc(0)));
    await until(() => messages.some((b) => b.readInt32BE(2) === 0xc59));
    const st = messages.find((b) => b.readInt32BE(2) === 0xc59).subarray(6);
    assert.equal(st.readInt32BE(0), role.id, 'Hồn Hoàn State is for this role');
  } finally {
    for (const ws of sockets) ws.terminate();
    if (child && child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
