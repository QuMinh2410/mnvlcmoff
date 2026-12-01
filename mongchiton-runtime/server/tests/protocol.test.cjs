const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { spawn } = require("node:child_process"),
  fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { once } = require("node:events"),
  { WebSocket } = require("ws");
test("original client HTTP and binary login, movement persistence, invalid session", async () => {
  let dir = fs.mkdtempSync(path.join(os.tmpdir(), "mct-test-")),
    port = 32179;
  let child = spawn(process.execPath, ["server/index.cjs"], {
    env: {
      ...process.env,OPEN_LOGIN:"1",MYSQL_URL:"",REDIS_URL:"",TRAINING_DUMMY:"1",
      PORT: String(port),
      SAVE_INTERVAL_MS: "10",
      STATE_FILE: path.join(dir, "state.json"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let ws;
  try {
    await once(child.stdout, "data");
    const api = async (route, body) =>
      (
        await fetch("http://127.0.0.1:" + port + route, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        })
      ).json();
    let login = await api("/api/login", { account: "test" });
    assert.ok(login.token);
    let channel = await api("/api/channel/select", {
      token: login.token,
      channel: 1000,
    });
    assert.equal(channel.channel.id, 1000);
    let { role } = await api("/api/role/create", {
      token: login.token,
      name: "Test",
      party: 1,
      head: 10,
    });
    ws = new WebSocket("ws://127.0.0.1:" + port + "/ws");
    await once(ws, "open");
    const frame = (id, b) => {
      let h = Buffer.alloc(6);
      h.writeUInt16BE(b.length + 6);
      h.writeInt32BE(id, 2);
      return Buffer.concat([h, b]);
    };
    let token = Buffer.from(login.token),
      hello = Buffer.alloc(4 + token.length + 4 + 4);
    hello.writeUInt16BE(3);
    hello.writeUInt16BE(token.length, 2);
    token.copy(hello, 4);
    hello.writeInt32BE(role.id, 4 + token.length);
    let messages = [];
    ws.on("message", (b) => messages.push(b));
    ws.send(frame(1, hello));
    await once(ws, "message");
    for(let i=0;i<100&&!messages.some(b=>b.readInt32BE(2)===102);i++)await new Promise(r=>setTimeout(r,10));
    assert.deepEqual(
      messages.map((b) => b.readInt32BE(2)),
      [101, 113, 380, 1210, 210, 1400, 211, 1212, 240, 1660, 1441, 241, 241, 850, 102],
    );
    const duplicate = new WebSocket("ws://127.0.0.1:" + port + "/ws");
    await once(duplicate, "open");
    duplicate.send(frame(1, hello));
    assert.equal((await once(duplicate, "close"))[0], 1008);
    const health = await (await fetch("http://127.0.0.1:" + port + "/healthz")).json();
    assert.equal(health.ok, true);
    assert.ok(health.packetsOut > 0);
    const unauthorized = await fetch("http://127.0.0.1:" + port + "/api/role/create", {
      method: "POST", headers: {"content-type":"application/json"}, body: JSON.stringify({name:"intruder"})
    });
    assert.equal(unauthorized.status, 401);
    ws.send(frame(2, Buffer.from([0, 0, 78, 33])));
    await new Promise(r => setTimeout(r, 40));
    const destination = Buffer.alloc(4);
    destination.writeInt32BE(20160);
    ws.send(frame(2040, destination));
    for (let i = 0; i < 100 && !messages.some(b => b.readInt32BE(2) === 2060); i++)
      await new Promise(r => setTimeout(r, 10));
    const portal = messages.find(b => b.readInt32BE(2) === 2060);
    assert.ok(portal, "world map click must open the original travel panel");
    assert.equal(portal.readInt32BE(6), 20160);
    assert.equal(portal.readInt32BE(10), 1);
    assert.equal(portal[14], 0, "instant travel available for the quoted fee");
    let walk = Buffer.from([0, 85, 0, 92, 2, 0x33, 0]);
    ws.send(frame(10061, walk));
    await new Promise((r) => setTimeout(r, 40));
    let state = JSON.parse(fs.readFileSync(path.join(dir, "state.json")));
    assert.equal(state.roles[0].x, 87);
    assert.equal(state.roles[0].y, 92);
    // Character sheet and skills must exist before the user presses C/V.
    assert.ok(
      messages.find((b) => b.readInt32BE(2) === 210).readUInt16BE(6) > 0,
    );
    let allocation = Buffer.alloc(16);
    allocation.writeInt32BE(3);
    ws.send(frame(371, allocation));
    await new Promise((r) => setTimeout(r, 40));
    state = JSON.parse(fs.readFileSync(path.join(dir, "state.json")));
    for(let i=0;i<100&&state.roles[0].points[0]!==3;i++){
      await new Promise(r=>setTimeout(r,10));
      state=JSON.parse(fs.readFileSync(path.join(dir,"state.json")));
    }
    assert.deepEqual(state.roles[0].points, [3, 0, 0, 0]);
    assert.equal(state.roles[0].free, 7);
    allocation.writeInt32BE(-1);
    ws.send(frame(371, allocation));
    await new Promise((r) => setTimeout(r, 40));
    state = JSON.parse(fs.readFileSync(path.join(dir, "state.json")));
    assert.equal(state.roles[0].free, 7);
    const slot = Buffer.alloc(5);
    slot.writeInt32BE(51011);
    slot[4] = 4;
    ws.send(frame(201, slot));
    ws.send(frame(2, Buffer.from([0, 0, 78, 33])));
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(messages.some((b) => b.readInt32BE(2) === 103));
    const walkToTarget = Buffer.from([0, 87, 0, 92, 3, 0x33, 0x40, 0]);
    ws.send(frame(10061, walkToTarget));
    await new Promise((r) => setTimeout(r, 40));
    const cast = Buffer.alloc(8);
    cast.writeInt32BE(51011);
    cast.writeUInt32BE(500001, 4);
    ws.send(frame(200, cast));
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(
      messages.some((b) => b.readInt32BE(2) === 214),
      "cast animation",
    );
    assert.ok(
      messages.some(
        (b) => b.readInt32BE(2) === 110 && b.readInt32BE(10) < 2_000_000_000 && b.readInt32BE(14) === 2_000_000_000,
      ),
      "target lost HP",
    );
    state = JSON.parse(fs.readFileSync(path.join(dir, "state.json")));
    assert.equal(state.roles[0].known["51011"].slot, 4);
    const walletBefore = state.roles[0].wallet.gold;
    destination.writeInt32BE(20002);
    ws.send(frame(2041, destination));
    for (let i = 0; i < 100; i++) {
      await new Promise(r => setTimeout(r, 10));
      state = JSON.parse(fs.readFileSync(path.join(dir, "state.json")));
      if (state.roles[0].scene === 20002) break;
    }
    assert.equal(state.roles[0].scene, 20002);
    assert.equal(state.roles[0].wallet.gold, walletBefore - 1);
    // Repeated requests during scene loading must never charge twice.
    ws.send(frame(2041, destination));
    await new Promise(r => setTimeout(r, 40));
    state = JSON.parse(fs.readFileSync(path.join(dir, "state.json")));
    assert.equal(state.roles[0].wallet.gold, walletBefore - 1);
    ws.close();
    await once(ws, "close");
    ws = new WebSocket("ws://127.0.0.1:" + port + "/ws");
    await once(ws, "open");
    hello.fill(120, 4, 4 + token.length);
    ws.send(frame(1, hello));
    let [code] = await once(ws, "close");
    assert.equal(code, 1008);
  } finally {
    ws?.terminate();
    child.kill();
    await once(child, "exit");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
