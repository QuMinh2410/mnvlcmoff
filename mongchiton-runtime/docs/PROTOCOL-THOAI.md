# Thoại trong game (voice messages) protocol

Read out of the original client, build `7c1bebf98598`. "Tin nhắn thoại" is **recorded push-to-talk
audio** sent over the chat channels and relayed by the server. The audio is opaque to the server,
which only stores and relays the bytes. Implemented in `server/src/gameplay/voice.cjs`.

## What the client supports (decoded)

- A `voice` module, `ctx.game.voice`, registered in `main.js` (`a97({name:"voice", init…})`). It
  records with an AudioWorklet (`./features/voice/capture-worklet.js`, 16 kHz mono: the module
  computes `durationMs = floor(samples.length / 16)`), push-to-talk: *"Giữ để nói, thả tay để gửi
  tin nhắn thoại"*. UI classes `vc-mic-chat`, `vc-bubble`, `vc-rec-time`, `css/voice.css`.
- Note: the single literal `voice` elsewhere in a chunk is the Web-Audio polyphony pool
  (`voices`, with `src`/`gain`/`lru`), **not** this feature. The real voice-chat module is
  `ctx.game.voice` above.
- The mic button only mounts when the chat UI has the extended frame (`features/social`), and the
  client copy *"Tin nhắn thoại chỉ dành cho người chơi trên điện thoại"* marks it mobile-first, but
  the wire protocol is active regardless; the server implements the relay.
- Voice-capable chat channels are `wW = [0,1,2,3,4]`; `vW = [2,3,4]` auto-play on arrival. The
  channel byte is the same one text chat sends in packet 4 / receives in 108. A whisper carries a
  target name (*"Chưa chọn người nhận: … gõ /w tên"*).
- The player can mute a sender (context menu); the mute set is server state, echoed to the client in
  the config packet. The server can disable voice entirely (*"Máy chủ đang tắt tin nhắn thoại"*).

The opcodes are numeric literals in the voice module; the readers/writers are inline. All integers
are big-endian.

## Opcodes

| id | dir | body | meaning |
|---|---|---|---|
| 2320 | C | `u32 nonce` · `u8 channel` · `str target` · `u16 durMs` · `u32 size` | `Begin` — start an upload; `target` is a whisper name, else `""`; `size` = total audio bytes |
| 2321 | C | `u32 nonce` · `u32 off` · `…bytes` | `Chunk` — raw audio at `off` (must equal bytes received so far); client chunks at 0x4000 |
| 2322 | C | `u32 clipId` | `Play` — ask the server for a clip's audio |
| 2323 | C | `u32 roleId` · `u8 muted` | `Mute` — 1 mute that sender, 0 unmute |
| 2340 | S | `u8 enabled` · `u16 maxMs` · `u16 minMs` · `u8 n` · `n × u32 mutedId` | `Config` |
| 2341 | S | `u32 nonce` · `u8 status` · `u32 clipId` | `Ack` of an upload — status 0 OK (clipId assigned) / 3 BadData / 4 Disabled / 5 Timeout / 6 TooFast |
| 2342 | S | `u32 id` · `u8 channel` · `u8 flags` · `u32 from` · `str fromName` · `u32 to` · `str toName` · `u16 durMs` · `u32 size` | `Notify` — a voice message is available; audio is pulled lazily |
| 2343 | S | `u32 id` · `u32 total` · `u32 off` · `…bytes` | `Data` — a chunk of a clip's audio |
| 2344 | S | `u32 id` · `u8 status` | `End` — 0 Done / 2 Gone (unknown/expired) / 3 Retry |

Status codes: the client maps Ack 3→"Tin nhắn thoại không hợp lệ", 4→"Máy chủ đang tắt tin nhắn
thoại", 5→"Tin nhắn thoại đã quá hạn"; 6 (TooFast, server-local anti-spam) and any other non-zero
simply clear the "sending" state. `flags` bit 1 = whisper.

Inbound sizes in `validate()`: 2322 → 4, 2323 → 5 (exported as `voice.cjs packets.sizes`). 2320 and
2321 are variable and length-checked inside the module.

## Server behaviour (`server/src/gameplay/voice.cjs`)

- **Upload**: `Begin` validates enabled / channel ∈ {0..4} / `minMs ≤ durMs ≤ maxMs` / `1 ≤ size ≤
  maxClipBytes` and the anti-spam cooldown, then opens a per-socket reassembly buffer. `Chunk`
  appends in order (strict `off === got`, `len ≤ maxChunkBytes`, no overflow); a bad chunk aborts the
  upload with Ack BadData. On completion the server assigns a clip id, stores the clip (transient),
  Acks the sender (status OK + id) and **Notifies** the recipients.
- **Routing** mirrors the text-chat path (`app.cjs` id 4): a broadcast goes to every other ready
  client in the **same scene and place key**; a whisper (target set) goes only to the named online
  player (across scenes). A recipient who muted the sender is skipped. The sender is never notified
  (it keeps its own recording).
- **Playback**: `Play` streams the stored clip back as `Data` chunks (`streamChunkBytes` each) then
  `End(Done)`; an unknown/expired id answers `End(Gone)`.
- **Mute**: `Mute` updates `r.voice.muted` and persists it; the server enforces it on every relay.
- **Clip store**: in-memory only (never persisted on the role — too large), bounded by count, total
  bytes and TTL; the oldest clips are evicted.

## Local rules (`server/data/voice-rules.json`)

- `enabled` true — **LOCAL** switch (the client honours S2340.enabled).
- `maxMs` 15000, `minMs` 500 — **captured** client defaults (`al7.maxMs=0x3a98`, `al7.minMs=0x1f4`).
- `channels` [0,1,2,3,4] — **captured** (`wW`).
- `maxChunkBytes` 16384 — **captured** upload chunk size (0x4000).
- `maxClipBytes` 262144, `streamChunkBytes` 16384, `sendCooldownMs` 1500, `uploadTtlMs` 10000,
  `clipTtlMs` 300000, `maxClips` 512, `maxStoredBytes` 33554432 — **LOCAL** caps / anti-spam / store
  limits (the client carries none of these).

## Integration

- `gameplay.cjs` builds `voice` with `{send, clients, roles, save}`, chains `voice.handle` after the
  newer-build modules, and exports it. Voice packet ids (2320–2323) collide with nothing.
- `codec.cjs` spreads `voice.cjs packets.sizes` ({2322:4, 2323:5}) into `systemSizes`.
- `app.cjs` has **no** voice login line: a role that never records a voice message sends nothing, and
  the client falls back to its built-in defaults (which match this server's config). `voice.login(ws)`
  (sends S2340 config) exists for admin/refresh and tests; the server enforces every cap regardless.
- Admin (`src/admin/actions.cjs` `voice`): `{ clearMutes }` empties the character's mute list.
- Persisted role field: `r.voice = { muted: [roleId, …] }`.
