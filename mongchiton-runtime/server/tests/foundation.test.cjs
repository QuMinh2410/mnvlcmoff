const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer, frames, validate } = require('../src/network/codec.cjs');
const { Sessions } = require('../src/session/sessions.cjs');
const { Budget } = require('../src/network/budget.cjs');
test('codec retains big-endian framing and rejects truncated batches before dispatch', () => {
  const w = new Writer(); w.u16(10).i32(2).i32(20001);
  const frame = w.bytes();
  assert.equal(frame.toString('hex'), '000a0000000200004e21');
  assert.equal(frames(Buffer.concat([frame, frame])).length, 2);
  for (let i = 1; i < frame.length; i++) assert.throws(() => frames(Buffer.concat([frame, frame.subarray(0, i)])));
  validate(2, frame.subarray(6));
  const hello = new Writer(); hello.u16(3).str('token').i32(100001).u8(1).str('browser').u8(0);
  validate(1, hello.bytes());
  assert.throws(() => validate(1, hello.bytes().subarray(0, hello.bytes().length - 1))); 
  assert.throws(() => validate(3, Buffer.alloc(4)));
  assert.throws(() => validate(1, Buffer.from([0,3,0,20,0,0,0,0])));
  assert.throws(() => validate(4, Buffer.from([1,0,9])));
  assert.throws(() => validate(10061, Buffer.from([0,85,0,92,1,0xf0,0])));
  validate(10061, Buffer.from([0,85,0,92,2,0x33,0]));
});
test('sessions expire and enforce a bounded capacity', () => {
  const s = new Sessions(1000, 1); s.set('a','alice');
  assert.equal(s.get('a'), 'alice'); assert.equal(s.get('bad'), undefined);
  assert.throws(() => s.set('b','bob'));
  s.entries.get('a').expires = 0;
  assert.equal(s.get('a'), undefined); s.set('b','bob');
  assert.equal(s.get('b'), 'bob');
});
test('packet budget limits bursts and refills over elapsed time', () => {
  const b = new Budget(10,20,0);
  assert.equal(b.take(20,0),true); assert.equal(b.take(1,0),false);
  assert.equal(b.take(10,1000),true); assert.equal(b.take(21,100000),false);
});
