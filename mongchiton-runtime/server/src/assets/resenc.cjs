// The client's "resenc" format for data tables (chunk-XLVHUKE3, build 7c1bebf98598), both ways.
// server/scripts/client-data.cjs documents the layout and holds the reference decrypt; this module
// adds the inverse so the server can serve a table of its own in the exact form the client reads:
//
//   name  = "@data/<rel>" lowercased; file = hex(SHA256(key || "n" || name))[0..16 bytes] -> "<g>/xx/<rest>.vres"
//   .vres = "VRE1" | u8 rounds | u8 gen | u16 0 | u32 kid | 12-byte nonce | u32 encrypted length | data
//   kid   = first u32 LE of SHA256("vlcm-res-kid" || key); data = ChaCha(rounds, counter 0) of
//           (optionally gzip-compressed) JSON.
//
// ChaCha is a stream cipher, so encryption and decryption are the same keystream XOR. The nonce of a
// table we build is derived from its plaintext, so the same content always gives the same bytes (and
// the same ETag) across restarts.
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const MAGIC = 0x31455256; // "VRE1" little-endian
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();

function parseKey({ k, g }) {
  if (!/^[0-9a-f]{64}$/i.test(String(k))) throw Error('resenc: khoá phải là 64 ký tự hex');
  if (!Number.isInteger(g) || g < 1 || g > 255) throw Error('resenc: thế hệ khoá phải là 1..255');
  const raw = Buffer.from(k, 'hex');
  return { raw, gen: g, kid: sha('vlcm-res-kid', raw).readUInt32LE(0) };
}
const loadKey = (file) => parseKey(JSON.parse(fs.readFileSync(file, 'utf8')));

// Path under the build directory (v/<build>/) of a data table, e.g. "rese/1/4a/e141….vres".
function fileName(key, rel) {
  const name = ('@data/' + rel).replace(/\\/g, '/').toLowerCase();
  const h = sha(key.raw, 'n', name).subarray(0, 16).toString('hex');
  return `rese/${key.gen}/${h.slice(0, 2)}/${h.slice(2)}.vres`;
}

const rotl = (v, n) => (v << n) | (v >>> (32 - n));
function chacha(key, nonce, rounds, data) {
  const keyWords = Array.from({ length: 8 }, (_, i) => key.raw.readUInt32LE(i * 4));
  const nonceWords = Array.from({ length: 3 }, (_, i) => nonce.readUInt32LE(i * 4));
  const out = Buffer.from(data), state = new Uint32Array(16), x = new Uint32Array(16), block = Buffer.alloc(64);
  const qr = (a, b, c, d) => {
    x[a] += x[b]; x[d] = rotl(x[d] ^ x[a], 16); x[c] += x[d]; x[b] = rotl(x[b] ^ x[c], 12);
    x[a] += x[b]; x[d] = rotl(x[d] ^ x[a], 8); x[c] += x[d]; x[b] = rotl(x[b] ^ x[c], 7);
  };
  for (let off = 0, counter = 0; off < out.length; off += 64, counter++) {
    state.set([0x61707865, 0x3320646e, 0x79622d32, 0x6b206574, ...keyWords, counter, ...nonceWords]);
    x.set(state);
    for (let i = 0; i < rounds; i += 2) {
      qr(0, 4, 8, 12); qr(1, 5, 9, 13); qr(2, 6, 10, 14); qr(3, 7, 11, 15);
      qr(0, 5, 10, 15); qr(1, 6, 11, 12); qr(2, 7, 8, 13); qr(3, 4, 9, 14);
    }
    for (let i = 0; i < 16; i++) block.writeUInt32LE((x[i] + state[i]) >>> 0, i * 4);
    for (let i = 0; i < 64 && off + i < out.length; i++) out[off + i] ^= block[i];
  }
  return out;
}

// Returns { rounds, plain } (plain gunzipped when the payload was gzip).
function decrypt(key, buf) {
  if (buf.length < 28 || buf.readUInt32LE(0) !== MAGIC) throw Error('resenc: không phải file .vres');
  const rounds = buf[4];
  if (![8, 12, 20].includes(rounds)) throw Error('resenc: số vòng lạ ' + rounds);
  if (buf[5] !== key.gen || buf.readUInt32LE(8) !== key.kid) throw Error('resenc: khoá không khớp');
  const body = buf.subarray(28), limit = buf.readUInt32LE(24);
  const encrypted = limit === 0xffffffff || limit >= body.length ? body : body.subarray(0, limit);
  let plain = Buffer.concat([chacha(key, buf.subarray(12, 24), rounds, encrypted), body.subarray(encrypted.length)]);
  if (plain[0] === 0x1f && plain[1] === 0x8b) plain = zlib.gunzipSync(plain);
  return { rounds, plain };
}

// The inverse: gzip the plaintext (the client inflates any payload starting 1f 8b) and encrypt it
// whole (length field 0xffffffff), as the shipped tables are.
function encrypt(key, plain, { rounds = 20, gzip = true } = {}) {
  if (![8, 12, 20].includes(rounds)) throw Error('resenc: số vòng lạ ' + rounds);
  const payload = gzip ? zlib.gzipSync(plain, { level: 9, mtime: 0 }) : Buffer.from(plain);
  const nonce = sha('vlcm-resenc-nonce', key.raw, plain).subarray(0, 12);
  const head = Buffer.alloc(28);
  head.writeUInt32LE(MAGIC, 0); head[4] = rounds; head[5] = key.gen; head.writeUInt16LE(0, 6);
  head.writeUInt32LE(key.kid, 8); nonce.copy(head, 12); head.writeUInt32LE(0xffffffff, 24);
  return Buffer.concat([head, chacha(key, nonce, rounds, payload)]);
}

module.exports = { parseKey, loadKey, fileName, decrypt, encrypt };
