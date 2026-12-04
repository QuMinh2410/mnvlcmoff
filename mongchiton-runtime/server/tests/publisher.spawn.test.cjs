// Over-the-wire: spawn the real server and exercise the publisher layer's new wire path — the lazy
// item-definition fetch (C1663 DefAsk → S240). The full 4000+ catalog cannot ride one login S240 frame
// (u16-capped), so publisher items are NOT in the login burst; the client asks for them by id and the
// server answers with just those defs. Port in the 43500-43599 range. Guarded on the publisher layer.
const { test } = require('node:test'); const assert = require('node:assert/strict');
const { spawn } = require('node:child_process'); const { once } = require('node:events');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'); const { WebSocket } = require('ws');
const { Writer } = require('../src/network/codec.cjs');
const publisher = require('../src/data/publisher.cjs');

const delay = ms => new Promise(r => setTimeout(r, ms));
function frame(id, body = Buffer.alloc(0)) { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; }
async function until(fn) { for (let i = 0; i < 300; i++) { const v = fn(); if (v) return v; await delay(10); } throw Error('Timed out'); }
// Parse an S240 body into [{id,name}] (we only need the first two fields of each def).
function parseDefs(body) {
  let p = 0; const n = body.readUInt16BE(p); p += 2; const out = [];
  for (let i = 0; i < n; i++) {
    const id = body.readInt32BE(p); p += 4; p += 1 /*kind*/ + 2 /*limitGrade*/;
    const len = body.readUInt16BE(p); p += 2; const name = body.toString('utf8', p, p + len); p += len;
    // skip the rest of this record: party u8, position i32, 4×f64, attackSpeed i32, moveSpeed i32,
    // hp f64, mp f64, sp i32, icon i32, iconBig i32, model i32, coolingTime i32, publicType u8,
    // publicTime i32, stack i32, buyPrice i32, salePrice i32, flags u8, durability i32, drugType u16,
    // drugValue i32, then 7×i32 optMax.
    p += 1 + 4 + 32 + 4 + 4 + 8 + 8 + 4 + 4 + 4 + 4 + 4 + 1 + 4 + 4 + 4 + 4 + 1 + 4 + 2 + 4 + 28;
    out.push({ id, name });
  }
  return out;
}

test('a publisher item is fetched over the wire via C1663 DefAsk, not the login burst', { skip: !publisher.present, timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mct-pub-'));
  const port = 43517, state = path.join(dir, 'state.json');
  let child; const sockets = [];
  try {
    child = spawn(process.execPath, ['server/index.cjs'], { env: { ...process.env,
      OPEN_LOGIN: '1', OFFLINE: '1', MYSQL_URL: '', REDIS_URL: '', PORT: String(port), STATE_FILE: state,
      SAVE_INTERVAL_MS: '60000', CDN_MISS_LOG: path.join(dir, 'miss.log') }, stdio: ['ignore', 'pipe', 'pipe'] });
    await once(child.stdout, 'data');
    const api = async (route, body) => (await fetch(`http://127.0.0.1:${port}/api/${route}`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    const { token } = await api('login', { account: 'pub' });
    const { role } = await api('role/create', { token, name: 'pub', party: 1, head: 10 });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); sockets.push(ws); await once(ws, 'open');
    const msgs = []; ws.on('message', b => msgs.push(b));
    const hello = Buffer.alloc(8 + Buffer.byteLength(token)); hello.writeUInt16BE(3);
    hello.writeUInt16BE(Buffer.byteLength(token), 2); hello.write(token, 4); hello.writeInt32BE(role.id, 4 + Buffer.byteLength(token));
    ws.send(frame(1, hello));
    await until(() => msgs.some(b => b.readInt32BE(2) === 102));

    // A publisher-only weapon (101111 Mộc Côn): present in the server catalog, absent from the login S240.
    const want = 101111;
    assert.ok(publisher.catalog.has(want), 'the publisher catalog has the item');
    const loginDefIds = new Set(msgs.filter(b => b.readInt32BE(2) === 240).flatMap(b => parseDefs(b.subarray(6)).map(d => d.id)));
    assert.ok(loginDefIds.size > 0 && !loginDefIds.has(want), 'the publisher item is NOT in the login definition burst');

    // Ask for it by id (C1663 DefAsk: u8 count, then count × i32 id) and get it back in an S240.
    msgs.length = 0;
    ws.send(frame(1663, new Writer().u8(1).i32(want).bytes()));
    const reply = await until(() => msgs.filter(b => b.readInt32BE(2) === 240).map(b => parseDefs(b.subarray(6))).find(list => list.some(d => d.id === want)));
    assert.equal(reply.find(d => d.id === want).name, 'Mộc Côn', 'the server answered with the publisher definition');
  } finally {
    for (const ws of sockets) ws.terminate();
    if (child && child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
