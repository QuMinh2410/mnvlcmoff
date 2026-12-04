// Thoại trong game — recorded push-to-talk voice messages, relayed by the server. Decoded from the
// original client, build 7c1bebf98598: the module is `ctx.game.voice` (main.js a97({name:"voice"})),
// recording through ./features/voice/capture-worklet.js (push-to-talk: "Giữ để nói, thả tay để gửi
// tin nhắn thoại"). The audio is opaque to the server, which only stores and relays the bytes.
//
// Wire layout (opcodes are numeric literals in the voice module; readers/writers inline). See
// docs/PROTOCOL-THOAI.md.
//   C 2320 Begin   u32 nonce, u8 channel, str target, u16 durMs, u32 size   (target = whisper name, else "")
//   C 2321 Chunk   u32 nonce, u32 off, <raw audio bytes>                     (off === bytes received so far)
//   C 2322 Play    u32 clipId                                               (ask the server for a clip's audio)
//   C 2323 Mute    u32 roleId, u8 muted                                     (1 = mute sender, 0 = unmute)
//   S 2340 Config  u8 enabled, u16 maxMs, u16 minMs, u8 n, n*u32 mutedId
//   S 2341 Ack     u32 nonce, u8 status, u32 clipId                         (status 0 OK / 3 badData / 4 disabled / 5 timeout / 6 tooFast)
//   S 2342 Notify  u32 id, u8 channel, u8 flags, u32 from, str fromName, u32 to, str toName, u16 durMs, u32 size
//   S 2343 Data    u32 id, u32 total, u32 off, <raw audio bytes>
//   S 2344 End     u32 id, u8 status                                        (status 0 done / 2 gone / 3 retry)
// Caps, cooldown and store limits with no captured value are LOCAL, in server/data/voice-rules.json.
const rules = require("../../data/voice-rules.json");

const C_BEGIN = 2320,
  C_CHUNK = 2321,
  C_PLAY = 2322,
  C_MUTE = 2323;
const S_CONFIG = 2340,
  S_ACK = 2341,
  S_NOTIFY = 2342,
  S_DATA = 2343,
  S_END = 2344;
const ACK = { OK: 0, BadData: 3, Disabled: 4, Timeout: 5, TooFast: 6 };
const END = { Done: 0, Gone: 2, Retry: 3 };

const ENABLED = rules.enabled !== false;
const MAX_MS = rules.maxMs | 0;
const MIN_MS = rules.minMs | 0;
const CHANNELS = new Set(rules.channels || [0, 1, 2, 3, 4]);
const MAX_CLIP = rules.maxClipBytes | 0;
const MAX_CHUNK = rules.maxChunkBytes | 0;
const STREAM_CHUNK = Math.max(1, rules.streamChunkBytes | 0);
const SEND_COOLDOWN = rules.sendCooldownMs | 0;
const UPLOAD_TTL = rules.uploadTtlMs | 0;
const CLIP_TTL = rules.clipTtlMs | 0;
const MAX_CLIPS = Math.max(1, rules.maxClips | 0);
const MAX_STORED = rules.maxStoredBytes | 0;

function init(r) {
  r.voice ||= { muted: [] };
  if (!Array.isArray(r.voice.muted)) r.voice.muted = [];
  return r.voice;
}

module.exports = function createVoice({
  send,
  clients,
  save,
  now = Date.now,
}) {
  // Reassembled clips kept for relay/playback: id -> { from, fromName, channel, flags, to, toName,
  // durMs, size, data, at }. Transient (never persisted on the role — too large).
  const clips = new Map();
  let nextId = 1,
    storedBytes = 0;

  function evict() {
    const t = now();
    for (const [id, c] of clips)
      if (CLIP_TTL && t - c.at > CLIP_TTL) {
        storedBytes -= c.size;
        clips.delete(id);
      }
    while (clips.size > MAX_CLIPS || (MAX_STORED && storedBytes > MAX_STORED)) {
      const [id, c] = clips.entries().next().value;
      storedBytes -= c.size;
      clips.delete(id);
    }
  }
  const placeKey = (ws) => ws.entity?.place ?? ws.role?.scene;
  const online = (name) =>
    [...clients].find((p) => p.ready && p.role && p.role.name === name);
  const mutes = (ws) => (ws.role?.voice?.muted || []);

  function config(ws) {
    const muted = mutes(ws);
    send(ws, S_CONFIG, (w) => {
      w.u8(ENABLED ? 1 : 0).u16(MAX_MS).u16(MIN_MS).u8(Math.min(255, muted.length));
      for (const id of muted.slice(0, 255)) w.u32(id >>> 0);
    });
  }
  const ack = (ws, nonce, status, clipId = 0) =>
    send(ws, S_ACK, (w) => w.u32(nonce >>> 0).u8(status).u32(clipId >>> 0));

  function notify(peer, c) {
    send(peer, S_NOTIFY, (w) =>
      w
        .u32(c.id >>> 0)
        .u8(c.channel)
        .u8(c.flags)
        .u32(c.from >>> 0)
        .str(c.fromName)
        .u32(c.to >>> 0)
        .str(c.toName)
        .u16(c.durMs)
        .u32(c.size >>> 0),
    );
  }

  // Deliver the notification to the channel's recipients, the same per-scene / per-place rule the
  // text chat (app.cjs id 4) uses, or to a single whisper target. A recipient who muted the sender
  // is skipped.
  function broadcast(ws, c) {
    if (c.toName) {
      const target = online(c.toName);
      if (target && target !== ws && !mutes(target).includes(c.from)) notify(target, c);
      return;
    }
    const r = ws.role,
      place = placeKey(ws);
    for (const peer of clients)
      if (
        peer !== ws &&
        peer.ready &&
        peer.role &&
        peer.role.scene === r.scene &&
        placeKey(peer) === place &&
        !mutes(peer).includes(c.from)
      )
        notify(peer, c);
  }

  function begin(ws, b) {
    if (b.length < 13) throw Error("voice begin length");
    let p = 0;
    const nonce = b.readUInt32BE(p);
    p += 4;
    const channel = b[p++];
    const nameLen = b.readUInt16BE(p);
    p += 2;
    if (p + nameLen + 6 !== b.length) throw Error("voice begin length");
    const target = b.toString("utf8", p, p + nameLen);
    p += nameLen;
    const durMs = b.readUInt16BE(p);
    p += 2;
    const size = b.readUInt32BE(p);
    delete ws.voiceUpload;
    if (!ENABLED) return ack(ws, nonce, ACK.Disabled);
    if (!CHANNELS.has(channel) || durMs < MIN_MS || durMs > MAX_MS || size < 1 || size > MAX_CLIP)
      return ack(ws, nonce, ACK.BadData);
    if (SEND_COOLDOWN && now() - (ws.voiceLastSendAt || 0) < SEND_COOLDOWN)
      return ack(ws, nonce, ACK.TooFast);
    ws.voiceUpload = {
      nonce,
      channel,
      target: target.slice(0, 64),
      durMs,
      size,
      buf: Buffer.alloc(size),
      got: 0,
      at: now(),
    };
  }

  function chunk(ws, b) {
    if (b.length < 8) throw Error("voice chunk length");
    const nonce = b.readUInt32BE(0),
      off = b.readUInt32BE(4),
      bytes = b.subarray(8),
      up = ws.voiceUpload;
    if (!up || up.nonce !== nonce) return; // stale / unknown upload: ignore
    if (UPLOAD_TTL && now() - up.at > UPLOAD_TTL) {
      delete ws.voiceUpload;
      return ack(ws, nonce, ACK.Timeout);
    }
    if (
      off !== up.got ||
      bytes.length === 0 ||
      bytes.length > MAX_CHUNK ||
      off + bytes.length > up.size
    ) {
      delete ws.voiceUpload;
      return ack(ws, nonce, ACK.BadData);
    }
    bytes.copy(up.buf, off);
    up.got += bytes.length;
    if (up.got < up.size) return;
    // Complete: store and relay.
    delete ws.voiceUpload;
    ws.voiceLastSendAt = now();
    const r = ws.role,
      id = nextId++,
      target = up.target ? online(up.target) : null;
    const c = {
      id,
      channel: up.channel,
      flags: up.target ? 1 : 0,
      from: r.id,
      fromName: r.name,
      to: target ? target.role.id : 0,
      toName: up.target,
      durMs: up.durMs,
      size: up.size,
      data: up.buf,
      at: now(),
    };
    clips.set(id, c);
    storedBytes += c.size;
    evict();
    ack(ws, nonce, ACK.OK, id);
    broadcast(ws, c);
    save();
  }

  function play(ws, b) {
    if (b.length !== 4) throw Error("voice play length");
    const id = b.readUInt32BE(0),
      c = clips.get(id);
    if (!c) return send(ws, S_END, (w) => w.u32(id >>> 0).u8(END.Gone));
    for (let off = 0; off < c.size; off += STREAM_CHUNK) {
      const end = Math.min(c.size, off + STREAM_CHUNK),
        slice = c.data.subarray(off, end);
      send(ws, S_DATA, (w) => {
        w.u32(id >>> 0).u32(c.size >>> 0).u32(off >>> 0);
        w.parts.push(slice); // raw audio bytes, length implied by the frame
      });
    }
    send(ws, S_END, (w) => w.u32(id >>> 0).u8(END.Done));
  }

  function mute(ws, b) {
    if (b.length !== 5) throw Error("voice mute length");
    const roleId = b.readUInt32BE(0),
      on = b[4] !== 0,
      v = init(ws.role);
    if (on) {
      if (!v.muted.includes(roleId)) v.muted.push(roleId);
    } else {
      v.muted = v.muted.filter((id) => id !== roleId);
    }
    save();
  }

  function handle(ws, id, b) {
    if (id !== C_BEGIN && id !== C_CHUNK && id !== C_PLAY && id !== C_MUTE) return false;
    if (!ws.ready) return true;
    init(ws.role);
    if (id === C_BEGIN) begin(ws, b);
    else if (id === C_CHUNK) chunk(ws, b);
    else if (id === C_PLAY) play(ws, b);
    else mute(ws, b);
    return true;
  }

  return {
    init,
    handle,
    config,
    // Request-driven / server-enforced: nothing is pushed unasked, so a role that never records a
    // voice message stays dormant. The client falls back to its own defaults (enabled, maxMs 15000,
    // minMs 500), which match this server's config, and the server enforces every cap regardless.
    login: (ws) => config(ws),
    logout: (ws) => delete ws.voiceUpload,
    clips, // exposed for tests
  };
};
module.exports.init = init;
module.exports.packets = {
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
  // Fixed-size inbound packets; C_BEGIN and C_CHUNK are variable and self-checked in the module.
  sizes: { [C_PLAY]: 4, [C_MUTE]: 5 },
};
