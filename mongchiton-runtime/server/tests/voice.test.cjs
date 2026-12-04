const { test } = require("node:test"),
  assert = require("node:assert/strict");
const create = require("../src/gameplay/voice.cjs");
const { Writer } = require("../src/network/codec.cjs");
const rules = require("../data/voice-rules.json");
const {
  C_BEGIN,
  C_CHUNK,
  C_PLAY,
  C_MUTE,
  S_CONFIG,
  S_ACK,
  S_NOTIFY,
  S_DATA,
  S_END,
  ACK,
  END,
  sizes,
} = create.packets;

// --- builders matching the client's writers ---
const begin = (nonce, channel, target, durMs, size) =>
  new Writer().u32(nonce).u8(channel).str(target).u16(durMs).u32(size).bytes();
const chunk = (nonce, off, bytes) =>
  Buffer.concat([new Writer().u32(nonce).u32(off).bytes(), bytes]);
const play = (id) => new Writer().u32(id).bytes();
const mute = (roleId, on) => new Writer().u32(roleId).u8(on ? 1 : 0).bytes();

// --- readers mirroring the client's on(...) handlers ---
const readConfig = (b) => {
  let p = 0;
  const enabled = b.readUInt8(p++) === 1;
  const maxMs = b.readUInt16BE(p);
  p += 2;
  const minMs = b.readUInt16BE(p);
  p += 2;
  const n = b.readUInt8(p++);
  const muted = [];
  for (let i = 0; i < n; i++) {
    muted.push(b.readUInt32BE(p));
    p += 4;
  }
  return { enabled, maxMs, minMs, muted };
};
const readAck = (b) => ({
  nonce: b.readUInt32BE(0),
  status: b.readUInt8(4),
  clipId: b.readUInt32BE(5),
});
const readNotify = (b) => {
  let p = 0;
  const u32 = () => {
    const v = b.readUInt32BE(p);
    p += 4;
    return v;
  };
  const u8 = () => b.readUInt8(p++);
  const u16 = () => {
    const v = b.readUInt16BE(p);
    p += 2;
    return v;
  };
  const str = () => {
    const n = b.readUInt16BE(p);
    p += 2;
    const v = b.toString("utf8", p, p + n);
    p += n;
    return v;
  };
  return {
    id: u32(),
    channel: u8(),
    flags: u8(),
    from: u32(),
    fromName: str(),
    to: u32(),
    toName: str(),
    durMs: u16(),
    size: u32(),
  };
};
const readData = (b) => ({
  id: b.readUInt32BE(0),
  total: b.readUInt32BE(4),
  off: b.readUInt32BE(8),
  bytes: b.subarray(12),
});
const readEnd = (b) => ({ id: b.readUInt32BE(0), status: b.readUInt8(4) });

const T = 1_700_000_000_000;
const DUR = 2000; // within [minMs, maxMs]
const audio = (n, fill = 7) => Buffer.alloc(n, fill);

function world() {
  const packets = [];
  let saves = 0,
    clock = T;
  const mk = (id, name, scene, place) => ({
    ready: true,
    role: { id, name, scene },
    entity: { place: place ?? scene },
  });
  const sender = mk(1, "An", 100, "p");
  const near = mk(2, "Bình", 100, "p");
  const far = mk(3, "Cường", 200, "q");
  const clients = new Set([sender, near, far]);
  const m = create({
    send: (ws, id, fn) => {
      const w = new Writer();
      fn(w);
      packets.push({ ws, id, b: w.bytes() });
    },
    clients,
    roles: () => [...clients].map((c) => c.role),
    save: () => saves++,
    now: () => clock,
  });
  return {
    m,
    sender,
    near,
    far,
    clients,
    packets,
    saves: () => saves,
    setClock: (v) => (clock = v),
    advance: (d) => (clock += d),
    at: (ws, id) => packets.filter((p) => p.ws === ws && p.id === id),
    last: (ws, id) => packets.filter((p) => p.ws === ws && p.id === id).at(-1),
  };
}

// Upload a complete clip from `ws`; returns the ack.
function upload(w, ws, { nonce = 99, channel = 0, target = "", dur = DUR, bytes = audio(40) } = {}) {
  w.m.handle(ws, C_BEGIN, begin(nonce, channel, target, dur, bytes.length));
  // chunk it at 20 bytes to exercise the offset path
  for (let off = 0; off < bytes.length; off += 20)
    w.m.handle(ws, C_CHUNK, chunk(nonce, off, bytes.subarray(off, Math.min(bytes.length, off + 20))));
  return readAck(w.last(ws, S_ACK).b);
}

test("sizes: play/mute fixed, begin/chunk variable and self-checked", () => {
  assert.deepEqual(sizes, { [C_PLAY]: 4, [C_MUTE]: 5 });
  const w = world();
  assert.throws(() => w.m.handle(w.sender, C_BEGIN, Buffer.alloc(5)), /voice begin length/);
  assert.throws(() => w.m.handle(w.sender, C_CHUNK, Buffer.alloc(4)), /voice chunk length/);
  assert.equal(w.m.handle(w.sender, 999, Buffer.alloc(0)), false);
});

test("login pushes S2340 config with captured caps and the muted list", () => {
  const w = world();
  w.sender.role.voice = { muted: [55, 66] };
  w.m.login(w.sender);
  const c = readConfig(w.last(w.sender, S_CONFIG).b);
  assert.equal(c.enabled, rules.enabled !== false);
  assert.equal(c.maxMs, rules.maxMs);
  assert.equal(c.minMs, rules.minMs);
  assert.deepEqual(c.muted, [55, 66]);
});

test("a full upload acks the sender and notifies same-scene peers only", () => {
  const w = world();
  const bytes = audio(40, 0x11);
  const ack = upload(w, w.sender, { nonce: 1234, channel: 2, bytes });
  assert.equal(ack.nonce, 1234);
  assert.equal(ack.status, ACK.OK);
  assert.ok(ack.clipId >= 1);
  // sender gets the ack, not a notify
  assert.equal(w.at(w.sender, S_NOTIFY).length, 0);
  // same scene+place peer is notified; far peer and sender are not
  assert.equal(w.at(w.near, S_NOTIFY).length, 1);
  assert.equal(w.at(w.far, S_NOTIFY).length, 0);
  const n = readNotify(w.last(w.near, S_NOTIFY).b);
  assert.equal(n.id, ack.clipId);
  assert.equal(n.channel, 2);
  assert.equal(n.from, 1);
  assert.equal(n.fromName, "An");
  assert.equal(n.to, 0); // broadcast
  assert.equal(n.durMs, DUR);
  assert.equal(n.size, bytes.length);
  assert.ok(w.saves() >= 1);
});

test("bad duration, bad channel and oversize are rejected with BadData", () => {
  const w = world();
  w.m.handle(w.sender, C_BEGIN, begin(1, 0, "", rules.minMs - 1, 40));
  assert.equal(readAck(w.last(w.sender, S_ACK).b).status, ACK.BadData);
  w.m.handle(w.sender, C_BEGIN, begin(2, 0, "", rules.maxMs + 1, 40));
  assert.equal(readAck(w.last(w.sender, S_ACK).b).status, ACK.BadData);
  w.m.handle(w.sender, C_BEGIN, begin(3, 99, "", DUR, 40));
  assert.equal(readAck(w.last(w.sender, S_ACK).b).status, ACK.BadData);
  w.m.handle(w.sender, C_BEGIN, begin(4, 0, "", DUR, rules.maxClipBytes + 1));
  assert.equal(readAck(w.last(w.sender, S_ACK).b).status, ACK.BadData);
  // none of these relayed anything
  assert.equal(w.at(w.near, S_NOTIFY).length, 0);
});

test("a chunk with the wrong offset aborts the upload", () => {
  const w = world();
  w.m.handle(w.sender, C_BEGIN, begin(7, 0, "", DUR, 40));
  w.m.handle(w.sender, C_CHUNK, chunk(7, 8, audio(20))); // off should be 0
  const ack = readAck(w.last(w.sender, S_ACK).b);
  assert.equal(ack.status, ACK.BadData);
  assert.equal(w.at(w.near, S_NOTIFY).length, 0);
});

test("anti-spam cooldown blocks a second message until it elapses", () => {
  const w = world();
  assert.equal(upload(w, w.sender, { nonce: 1 }).status, ACK.OK);
  // immediate second attempt (same clock) is rejected
  w.m.handle(w.sender, C_BEGIN, begin(2, 0, "", DUR, 40));
  assert.equal(readAck(w.last(w.sender, S_ACK).b).status, ACK.TooFast);
  // after the cooldown it works again
  w.advance(rules.sendCooldownMs + 1);
  assert.equal(upload(w, w.sender, { nonce: 3 }).status, ACK.OK);
});

test("play streams the stored bytes back, then an End(Done)", () => {
  const w = world();
  const bytes = audio(50, 0xab);
  const ack = upload(w, w.sender, { nonce: 5, bytes });
  w.m.handle(w.near, C_PLAY, play(ack.clipId));
  const datas = w.at(w.near, S_DATA).map((p) => readData(p.b));
  assert.ok(datas.length >= 1);
  for (const d of datas) {
    assert.equal(d.id, ack.clipId);
    assert.equal(d.total, bytes.length);
  }
  const rebuilt = Buffer.concat(datas.map((d) => d.bytes));
  assert.deepEqual(rebuilt, bytes);
  const end = readEnd(w.last(w.near, S_END).b);
  assert.equal(end.id, ack.clipId);
  assert.equal(end.status, END.Done);
});

test("playing an unknown clip answers End(Gone)", () => {
  const w = world();
  w.m.handle(w.near, C_PLAY, play(999999));
  const end = readEnd(w.last(w.near, S_END).b);
  assert.equal(end.status, END.Gone);
});

test("mute persists on the role and suppresses the notify to a muter", () => {
  const w = world();
  // Bình mutes An (sender id 1)
  w.m.handle(w.near, C_MUTE, mute(1, true));
  assert.deepEqual(w.near.role.voice.muted, [1]);
  assert.ok(w.saves() >= 1);
  const ack = upload(w, w.sender, { nonce: 2 });
  assert.equal(ack.status, ACK.OK);
  assert.equal(w.at(w.near, S_NOTIFY).length, 0); // muted: no notify
  // unmute restores delivery
  w.m.handle(w.near, C_MUTE, mute(1, false));
  assert.deepEqual(w.near.role.voice.muted, []);
  w.advance(rules.sendCooldownMs + 1);
  upload(w, w.sender, { nonce: 3 });
  assert.equal(w.at(w.near, S_NOTIFY).length, 1);
});

test("a whisper (target set) reaches only the named player", () => {
  const w = world();
  const ack = upload(w, w.sender, { nonce: 4, channel: 0, target: "Cường" }); // far player, other scene
  assert.equal(ack.status, ACK.OK);
  assert.equal(w.at(w.near, S_NOTIFY).length, 0); // scene peer not told
  assert.equal(w.at(w.far, S_NOTIFY).length, 1); // the named target is, across scenes
  const n = readNotify(w.last(w.far, S_NOTIFY).b);
  assert.equal(n.flags, 1); // whisper flag
  assert.equal(n.to, 3);
  assert.equal(n.toName, "Cường");
});

test("voice role state round-trips through JSON", () => {
  const w = world();
  w.m.handle(w.sender, C_MUTE, mute(42, true));
  const saved = JSON.parse(JSON.stringify(w.sender.role));
  assert.deepEqual(saved.voice.muted, [42]);
});

test("dormant: not wired at login, and a pre-ready socket is answered with nothing", () => {
  const src = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../src/app.cjs"),
    "utf8",
  );
  assert.ok(!/voice\.login/.test(src), "app.cjs must not push voice config at login");
  const w = world();
  w.sender.ready = false;
  assert.equal(w.m.handle(w.sender, C_BEGIN, begin(1, 0, "", DUR, 40)), true);
  assert.equal(w.packets.length, 0);
});
