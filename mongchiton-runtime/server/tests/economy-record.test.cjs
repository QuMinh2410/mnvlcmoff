// Trade, mail and stall windows write items with economy-wire.writeRecord. An item upgraded through
// Rèn trang bị must keep its stars, opts, gems, innate and ascend there, laid out exactly as the
// client's ItemStore reader `I` (chunk-LTSCT4IL) parses them.
const { test } = require('node:test'), assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const { writeRecord } = require('../src/gameplay/economy-wire.cjs');

function readRecord(b) {
  let p = 0;
  const u8 = () => b[p++], i16 = () => { p += 2; return b.readInt16BE(p - 2); }, i32 = () => { p += 4; return b.readInt32BE(p - 4); };
  const r = { slot: i16(), id: i32(), count: i32(), quality: u8(), flags: u8(), dur: i32(), innate: u8() };
  r.stars = Array.from({ length: u8() }, () => u8());
  r.opts = Array.from({ length: u8() }, () => ({ type: u8(), val: i32() }));
  r.durMax = i32();
  r.gems = Array.from({ length: u8() }, () => ({ id: i32(), type: u8(), val: i32() }));
  r.cvType = u8(); r.cvVal = u8(); r.ascend = u8();
  assert.equal(p, b.length, 'the whole record was consumed');
  return r;
}

test('an upgraded item keeps its forge state in trade/mail/stall records', () => {
  const it = { slot: 101, id: 1004, count: 1, bind: false, stars: [1, 1, 1], opts: [{ type: 1, val: 50 }, { type: 5, val: 300 }],
    gems: [{ id: 6101, type: 1, val: 10 }], innate: 2, ascend: 1, cvType: 3, cvVal: 7 };
  const w = new Writer();
  assert.equal(writeRecord(w, it), w, 'writeRecord returns the writer, so callers can keep chaining');
  const r = readRecord(w.bytes());
  assert.deepEqual(r.stars, [1, 1, 1]);
  assert.deepEqual(r.opts, [{ type: 1, val: 50 }, { type: 5, val: 300 }]);
  assert.deepEqual(r.gems, [{ id: 6101, type: 1, val: 10 }]);
  assert.equal(r.innate, 2); assert.equal(r.ascend, 1); assert.equal(r.cvType, 3); assert.equal(r.cvVal, 7);
  assert.equal(r.flags & 1, 0, 'a tradeable item is not shown as bound');
});

test('a plain item record is unchanged: 27 bytes with empty tails', () => {
  const w = new Writer();
  writeRecord(w, { slot: 100, id: 1004, count: 2, bind: true });
  const b = w.bytes();
  assert.equal(b.length, 27);
  const r = readRecord(b);
  assert.deepEqual([r.stars, r.opts, r.gems], [[], [], []]);
  assert.equal(r.flags & 1, 1, 'a bound item shows the lock');
});
