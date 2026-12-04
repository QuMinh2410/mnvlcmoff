// Hiệu ứng bay (flying effects), ported from the newer build 29ee050459b0 (C 0xc9e / S 0xc9f).
// Pure test: the factory is called directly with a stub send; no server spawn, no port.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const makeFlying = require('../src/gameplay/flying-effects.cjs');
const rules = require('../data/flying-effects.json');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => {
    const { Writer } = require('../src/network/codec.cjs');
    const w = new Writer();
    fn(w);
    sent.push({ id, body: w.bytes() });
  };
  let saves = 0;
  const flying = makeFlying({ send, save: () => { saves++; } });
  const ws = { role: { id: 1 } };
  return { flying, ws, sent, saves: () => saves };
}

// Parse an S 0xc9f body the way chunk-Q2BG4H2M.js does.
function parseState(body) {
  let off = 0;
  const shown = body.readInt32BE(off); off += 4;
  const count = body.readUInt8(off); off += 1;
  const items = [];
  for (let i = 0; i < count; i++) {
    const id = body.readInt32BE(off); off += 4;
    const effect = body.readInt32BE(off); off += 4;
    const len = body.readUInt16BE(off); off += 2;
    const name = body.toString('utf8', off, off + len); off += len;
    const end = body.readDoubleBE(off); off += 8;
    items.push({ id, effect, name, end });
  }
  const open = body.readUInt8(off); off += 1;
  assert.equal(off, body.length, 'S 0xc9f fully consumed');
  return { shown, count, items, open };
}

const ANY = Number(Object.keys(rules.items)[0]);

test('C 0xc9e must be exactly 4 bytes (codec validate stays in sync)', () => {
  const { validate } = require('../src/network/codec.cjs');
  assert.throws(() => validate(0xc9e, Buffer.alloc(3)), /length/);
  assert.doesNotThrow(() => validate(0xc9e, Buffer.alloc(4)));
});

test('login is dormant for a role with no flying effects (nothing pushed)', () => {
  const s = setup();
  s.flying.login(s.ws);
  assert.equal(s.sent.length, 0, 'a normal mirrored-build character gets no S 0xc9f');
});

test('granted effects appear in the pushed state and selection round-trips', () => {
  const s = setup();
  assert.equal(s.flying.grant(s.ws.role, ANY), true);
  s.flying.login(s.ws);
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].id, 0xc9f);
  let st = parseState(s.sent[0].body);
  assert.equal(st.count, 1);
  assert.equal(st.shown, -1, 'nothing shown until chosen');
  assert.equal(st.items[0].id, ANY);
  assert.equal(st.items[0].effect, rules.items[String(ANY)].effect);
  assert.ok(st.items[0].name.length > 0, 'a Vietnamese name is supplied locally');

  // C 0xc9e {i32 ANY} selects it.
  const b = Buffer.alloc(4); b.writeInt32BE(ANY, 0);
  assert.equal(s.flying.handle(s.ws, 0xc9e, b), true);
  st = parseState(s.sent.at(-1).body);
  assert.equal(st.shown, ANY);

  // C 0xc9e {-1} clears it.
  const clr = Buffer.alloc(4); clr.writeInt32BE(-1, 0);
  s.flying.handle(s.ws, 0xc9e, clr);
  st = parseState(s.sent.at(-1).body);
  assert.equal(st.shown, -1);
});

test('an unowned id cannot be shown, and the handler only consumes 0xc9e', () => {
  const s = setup();
  s.flying.grant(s.ws.role, ANY);
  const b = Buffer.alloc(4); b.writeInt32BE(123456, 0); // not owned
  s.flying.handle(s.ws, 0xc9e, b);
  assert.equal(parseState(s.sent.at(-1).body).shown, -1);
  assert.equal(s.flying.handle(s.ws, 0x6e, Buffer.alloc(4)), false, 'leaves other packets alone');
});

test('expired effects are pruned from ownership and from the shown slot', () => {
  const s = setup();
  s.flying.grant(s.ws.role, ANY, 50); // 50 ms
  const b = Buffer.alloc(4); b.writeInt32BE(ANY, 0);
  s.flying.handle(s.ws, 0xc9e, b);
  assert.equal(s.ws.role.qixuan.shown, ANY);
  // Force expiry.
  s.ws.role.qixuan.items[0].end = Date.now() - 1;
  s.flying.login(s.ws); // triggers prune via active()
  assert.equal(s.flying.active(s.ws.role).length, 0);
  s.flying.state(s.ws);
  assert.equal(parseState(s.sent.at(-1).body).shown, -1, 'shown cleared once the effect expired');
});

test('an unknown item id cannot be granted', () => {
  const s = setup();
  assert.equal(s.flying.grant(s.ws.role, 999999), false);
});
