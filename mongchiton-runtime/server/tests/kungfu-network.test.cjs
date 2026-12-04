// The Công pháp panel over the wire: each tab's View answers with its own state packet at the size
// the client's reader expects, a learn answers with the shared Result, and GM 775 is swallowed
// without closing the socket.
const { test } = require("node:test"); const assert = require("node:assert/strict");
const { spawn } = require("node:child_process"); const { once } = require("node:events");
const fs = require("node:fs/promises"), os = require("node:os"), path = require("node:path"); const { WebSocket } = require("ws");
const delay = ms => new Promise(r => setTimeout(r, ms));
function frame(id, body) { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; }
async function until(fn) { for (let i = 0; i < 300; i++) { if (fn()) return; await delay(10); } throw Error("Timed out waiting for packet"); }
const of = (list, id) => list.filter(p => p.readInt32BE(2) === id);

test("Công pháp over the wire: Dịch Cân Kinh, Độc Cô and Giáng Long open, learn and report", { timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mct-kungfu-")), port = 41600, state = path.join(dir, "state.json");
  await fs.writeFile(state, JSON.stringify({ next: 2, roles: [{
    id: 1, account: "kf", name: "KF", party: 1, head: 10, sex: 0, body: 158, level: 80, scene: 20001, x: 85, y: 92, copper: 1e7,
    inventory: { pages: 1, cooldown: 0, originalCatalogVersion: 2, slots: [
      { slot: 100, id: 9408, count: 5 }, { slot: 101, id: 2042, count: 7 }, { slot: 102, id: 1231, count: 6 }] },
  }] }));
  const child = spawn(process.execPath, ["server/index.cjs"], { env: { ...process.env, OPEN_LOGIN: "1", MYSQL_URL: "", REDIS_URL: "",
    PORT: String(port), STATE_FILE: state, SAVE_INTERVAL_MS: "60000" }, stdio: ["ignore", "pipe", "pipe"] });
  let ws;
  try {
    await once(child.stdout, "data");
    const { token } = await (await fetch(`http://127.0.0.1:${port}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: "kf" }) })).json();
    ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); await once(ws, "open");
    const messages = []; let closed = false; ws.on("message", b => messages.push(b)); ws.on("close", () => { closed = true; });
    const hello = Buffer.alloc(8 + Buffer.byteLength(token)); hello.writeUInt16BE(3); hello.writeUInt16BE(Buffer.byteLength(token), 2); hello.write(token, 4); hello.writeInt32BE(1, 4 + Buffer.byteLength(token));
    ws.send(frame(1, hello));
    await until(() => of(messages, 102).length);
    const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
    await until(() => of(messages, 380).length);

    // The three View requests, as each page's open() sends them.
    ws.send(frame(760, Buffer.from([0]))); ws.send(frame(762, Buffer.from([0]))); ws.send(frame(766, Buffer.from([0])));
    await until(() => of(messages, 770).length && of(messages, 771).length && of(messages, 772).length);
    const dck = of(messages, 770).at(-1).subarray(6), dugu = of(messages, 771).at(-1).subarray(6), gl18 = of(messages, 772).at(-1).subarray(6);
    assert.equal(dck.length, 18); assert.equal(dck.readInt32BE(14), 5, "Dịch Cân Đơn in the bag");
    assert.equal(dugu.length, 22); assert.equal(dugu.readInt32BE(6), 6, "Hỗn Nguyên Đơn in the bag");
    assert.equal(gl18.length, 31); assert.equal(gl18.readInt32BE(27), 7, "Bí Kíp Giáng Long in the bag");
    assert.equal(gl18.readInt32BE(6), 88001, "the chưởng icon the page greys until thức 6");

    // GM 775 gets no answer and does not close the socket.
    ws.send(frame(775, Buffer.from([2, 12])));
    // One learn on each of the two new tabs: each answers with the shared 11-byte Result.
    ws.send(frame(761, Buffer.from([1, 0])));
    await until(() => of(messages, 773).some(p => p[6] === 2));
    ws.send(frame(767, Buffer.from([1])));
    await until(() => of(messages, 773).some(p => p[6] === 1));
    for (const p of of(messages, 773)) assert.equal(p.length - 6, 11);
    const dckResult = of(messages, 773).find(p => p[6] === 2);
    assert.ok([0, 1].includes(dckResult[8]), "Fail or OK, not Refused");
    assert.equal(dckResult.readInt32BE(13), 100, "cơ duyên gain");
    await until(() => of(messages, 770).length >= 2);
    assert.equal(of(messages, 770).at(-1).readInt32BE(6 + 14), 4, "one Dịch Cân Đơn spent");
    // Mix on a locked slot is answered with the state, not a closed socket.
    const mix = Buffer.alloc(5); mix[0] = 1; mix.writeInt32BE(53008, 1);
    const before = of(messages, 772).length;
    ws.send(frame(768, mix));
    await until(() => of(messages, 772).length > before);
    assert.equal(closed, false);
  } finally {
    ws?.terminate();
    if (child.exitCode === null) { const exit = once(child, "exit"); child.kill("SIGKILL"); await exit; }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
