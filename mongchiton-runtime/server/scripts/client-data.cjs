// Decrypt the shipped client's data files (data/*.json) into resolved-data/client-data/.
// Usage: node server/scripts/client-data.cjs [name.json ...]   (default: every name the client references)
//
// Format (client chunk-XLVHUKE3 "resenc", chunk-53P25WNB "datafetch", build 7c1bebf98598):
//   key   = server/config/resources.json {k: 64 hex, g: generation}
//   kid   = first u32 LE of SHA256("vlcm-res-kid" || key)
//   name  = "@data/<rel>" lowercased; file = hex(SHA256(key || "n" || name))[0..16 bytes] -> "xx/<rest>.vres"
//   url   = <cdn>/v/<build>/rese/<g>/<file>
//   .vres = "VRE1" | u8 rounds (8/12/20) | u8 gen | u16 0 | u32 kid | 12-byte nonce | u32 encrypted length (0xffffffff = all) | data
//   data is ChaCha(rounds) with counter 0, optionally gzip-compressed JSON.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '../..');
const BUILD = '7c1bebf98598';
const MIRROR = path.join(ROOT, 'client/cdn-mct.tepaylink.vn/h5');
const UPSTREAM = 'https://cdn-mct.tepaylink.vn/h5';
const OUT = path.join(ROOT, 'resolved-data/client-data');
// Every data/*.json literal found in the client bundles (decoded string tables).
const NAMES = ['amulet', 'arena', 'audio', 'dazuo', 'equip', 'feast', 'guide', 'hslk', 'kungfu', 'luckycard', 'm-bando',
  'map-movies', 'mentor', 'mobs', 'mobtalk', 'mount', 'mountfight', 'portals', 'prestige', 'shouji', 'skilltip', 'tuteng',
  'twitchgift', 'weapon', 'wedding', 'world', 'target'].map(n => n + '.json');

const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map(p => Buffer.from(p)))).digest();

function loadKey() {
  const { k, g } = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/config/resources.json'), 'utf8'));
  if (!/^[0-9a-f]{64}$/i.test(k)) throw Error('resources.json: bad key');
  const raw = Buffer.from(k, 'hex');
  return { raw, gen: g, kid: sha('vlcm-res-kid', raw).readUInt32LE(0) };
}
function fileName(key, rel) {
  const name = ('@data/' + rel).replace(/\\/g, '/').toLowerCase();
  const h = sha(key.raw, 'n', name).subarray(0, 16).toString('hex');
  return `rese/${key.gen}/${h.slice(0, 2)}/${h.slice(2)}.vres`;
}

const rotl = (v, n) => (v << n) | (v >>> (32 - n));
function chacha(keyWords, nonceWords, rounds, data) {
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
function decrypt(key, buf) {
  if (buf.length < 28 || buf.readUInt32LE(0) !== 0x31455256) throw Error('not a .vres file');
  const rounds = buf[4];
  if (![8, 12, 20].includes(rounds)) throw Error('unexpected rounds ' + rounds);
  if (buf[5] !== key.gen || buf.readUInt32LE(8) !== key.kid) throw Error('key mismatch');
  const keyWords = Array.from({ length: 8 }, (_, i) => key.raw.readUInt32LE(i * 4));
  const nonceWords = Array.from({ length: 3 }, (_, i) => buf.readUInt32LE(12 + i * 4));
  const body = buf.subarray(28), limit = buf.readUInt32LE(24);
  const encrypted = limit === 0xffffffff || limit >= body.length ? body : body.subarray(0, limit);
  let plain = Buffer.concat([chacha(keyWords, nonceWords, rounds, encrypted), body.subarray(encrypted.length)]);
  if (plain[0] === 0x1f && plain[1] === 0x8b) plain = zlib.gunzipSync(plain);
  return plain;
}

async function fetchVres(file) {
  const local = path.join(MIRROR, 'v', BUILD, file);
  if (fs.existsSync(local)) return { buf: fs.readFileSync(local), source: 'mirror' };
  const res = await fetch(`${UPSTREAM}/v/${BUILD}/${file}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) return { error: 'HTTP ' + res.status };
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(local), { recursive: true });
  fs.writeFileSync(local, buf); // keep the mirror complete, as the server's CDN fallback would
  return { buf, source: 'upstream' };
}

// The reference decrypt, also used by tests to check what the server re-encrypts (src/mobtalk.cjs).
module.exports = { loadKey, fileName, decrypt };

if (require.main === module) (async () => {
  const key = loadKey(), names = process.argv.slice(2).length ? process.argv.slice(2) : NAMES;
  fs.mkdirSync(OUT, { recursive: true });
  const report = [];
  for (const name of names) {
    const file = fileName(key, name);
    try {
      const got = await fetchVres(file);
      if (got.error) { report.push({ name, file, status: got.error }); continue; }
      const json = JSON.parse(decrypt(key, got.buf).toString('utf8'));
      fs.writeFileSync(path.join(OUT, name), JSON.stringify(json, null, 1));
      report.push({ name, file, status: 'ok', source: got.source, bytes: got.buf.length });
    } catch (error) { report.push({ name, file, status: 'error: ' + error.message }); }
  }
  for (const r of report) console.log(r.name.padEnd(16), r.status.padEnd(10), r.source || '', r.bytes || '', r.file);
  fs.writeFileSync(path.join(OUT, '_index.json'), JSON.stringify({ build: BUILD, decryptedAt: new Date().toISOString(), files: report }, null, 1));
})();
