// Over-the-wire smoke test for Bế Quan (biguan) and Thoại (voice): a real server, the binary
// protocol, two sockets. Port in the agent's reserved 43200–43299 range.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path");
const { WebSocket } = require("ws");

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = (id, body) => {
  const b = Buffer.alloc(6 + body.length);
  b.writeUInt16BE(b.length);
  b.writeInt32BE(id, 2);
  body.copy(b, 6);
  return b;
};
async function until(fn) {
  for (let i = 0; i < 200; i++) {
    const v = fn();
    if (v) return v;
    await delay(10);
  }
  throw Error("Timed out waiting for packet");
}
const pid = (b) => b.readInt32BE(2);
const bodyOf = (b) => b.subarray(6);

test("biguan + voice over the wire", { timeout: 20000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mct-bgvc-"));
  const port = 43210,
    state = path.join(dir, "state.json");
  let child;
  const sockets = [];
  const start = async () => {
    child = spawn(process.execPath, ["server/index.cjs"], {
      env: {
        ...process.env,
        OPEN_LOGIN: "1",
        OFFLINE: "1",
        TRAINING_DUMMY: "1",
        MYSQL_URL: "",
        REDIS_URL: "",
        PORT: String(port),
        STATE_FILE: state,
        CDN_MISS_LOG: path.join(dir, "cdn-miss.log"),
        SAVE_INTERVAL_MS: "60000",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await once(child.stdout, "data");
  };
  const api = async (route, body) =>
    (
      await fetch(`http://127.0.0.1:${port}/api/${route}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).json();

  async function connect(account) {
    const { token } = await api("login", { account });
    const { role } = await api("role/create", { token, name: account, party: 1, head: 10 });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    sockets.push(ws);
    await once(ws, "open");
    const messages = [];
    ws.on("message", (b) => messages.push(b));
    const tlen = Buffer.byteLength(token);
    const hello = Buffer.alloc(8 + tlen);
    hello.writeUInt16BE(3);
    hello.writeUInt16BE(tlen, 2);
    hello.write(token, 4);
    hello.writeInt32BE(role.id, 4 + tlen);
    ws.send(frame(1, hello));
    const enter = await until(() => messages.find((b) => pid(b) === 102));
    const scene = bodyOf(enter).readInt32BE(0);
    const ready = Buffer.alloc(4);
    ready.writeInt32BE(scene);
    ws.send(frame(2, ready));
    await until(() => messages.some((b) => pid(b) === 103));
    return { ws, messages, role, scene };
  }

  try {
    await start();
    const a = await connect("bgA");
    const b = await connect("bgB");
    assert.equal(a.scene, b.scene, "both roles start in the same scene");
    // each sees the other enter AOI (103 body is u16 count, then the entity, which starts u32 id)
    await until(() => a.messages.some((m) => pid(m) === 103 && bodyOf(m).readUInt32BE(2) === b.role.id));

    // --- Bế Quan: open (shared packet 740, system 4) -> S756 state ---
    a.messages.length = 0;
    a.ws.send(frame(740, Buffer.from([4, 0, 0, 0, 0]))); // u8 system=4, i32 counter=0
    const state756 = bodyOf(await until(() => a.messages.find((m) => pid(m) === 756)));
    assert.equal(state756.length, 12);
    assert.equal(state756.readInt32BE(0), 0); // sec: fresh role, nothing accrued yet
    // claim with nothing accrued -> S758 Result, status Refused (2), system 4
    a.ws.send(frame(744, Buffer.from([1]))); // op Claim
    const result758 = bodyOf(await until(() => a.messages.find((m) => pid(m) === 758)));
    assert.equal(result758.length, 11);
    assert.equal(result758[0], 4); // system = Biguan
    assert.equal(result758[1], 1); // op = Claim
    assert.equal(result758[2], 2); // status = Refused

    // meridian still answers its own 740 (system 1): the chain is intact
    a.messages.length = 0;
    a.ws.send(frame(740, Buffer.from([1, 0, 0, 0, 0])));
    await until(() => a.messages.some((m) => pid(m) === 752)); // MeridianState

    // --- Thoại: A uploads a short clip, B is notified and plays it back ---
    a.messages.length = 0;
    b.messages.length = 0;
    const clip = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const nonce = 0xabc;
    const begin = Buffer.alloc(13);
    let p = 0;
    begin.writeUInt32BE(nonce, p);
    p += 4;
    begin.writeUInt8(0, p++); // channel 0
    begin.writeUInt16BE(0, p); // target length 0 (broadcast)
    p += 2;
    begin.writeUInt16BE(2000, p); // durMs
    p += 2;
    begin.writeUInt32BE(clip.length, p); // size
    a.ws.send(frame(2320, begin));
    const ch = Buffer.concat([Buffer.alloc(8), clip]);
    ch.writeUInt32BE(nonce, 0);
    ch.writeUInt32BE(0, 4); // offset
    a.ws.send(frame(2321, ch));

    const ack = bodyOf(await until(() => a.messages.find((m) => pid(m) === 2341)));
    assert.equal(ack.readUInt32BE(0), nonce);
    assert.equal(ack.readUInt8(4), 0); // status OK
    const clipId = ack.readUInt32BE(5);
    assert.ok(clipId >= 1);

    const notify = bodyOf(await until(() => b.messages.find((m) => pid(m) === 2342)));
    assert.equal(notify.readUInt32BE(0), clipId);
    assert.equal(notify.readUInt32BE(4 + 1 + 1), a.role.id); // from, after id/channel/flags

    // B asks for the audio -> S2343 data chunk(s) + S2344 end
    b.messages.length = 0;
    const playBody = Buffer.alloc(4);
    playBody.writeUInt32BE(clipId);
    b.ws.send(frame(2322, playBody));
    await until(() => b.messages.some((m) => pid(m) === 2344));
    const datas = b.messages.filter((m) => pid(m) === 2343).map((m) => bodyOf(m));
    const rebuilt = Buffer.concat(datas.map((d) => d.subarray(12)));
    assert.deepEqual(rebuilt, clip);
    const end = bodyOf(b.messages.find((m) => pid(m) === 2344));
    assert.equal(end.readUInt8(4), 0); // Done
  } finally {
    for (const ws of sockets) ws.terminate();
    if (child && child.exitCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
});
