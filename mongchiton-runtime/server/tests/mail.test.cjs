const { test } = require('node:test'), assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const createMail = require('../src/gameplay/mail.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const { C, S, FLAG, OP, CODE } = createMail;

const body = fn => { const w = new Writer(); fn?.(w); return w.bytes(); };
const POTION = 900001, SWORD = 900101;
function role(id, name, slots = []) {
  return { id, name, level: 20, copper: 1000, wallet: { gold: 100, locked: 0 },
    inventory: { pages: 1, slots, cooldown: 0, originalCatalogVersion: 2 } };
}
function harness(roles, online = [], clock = { t: Date.parse('2026-12-01T00:00:00Z') }) {
  const packets = [], clients = new Set(online);
  let saves = 0;
  const send = (p, id, fn) => packets.push({ p, id, b: body(fn) });
  const inventory = createInventory({ send, save: () => {} });
  const api = createMail({ send, clients, roles: () => roles, save: () => { saves++; }, inventory, now: () => clock.t });
  const last = (id, who) => [...packets].reverse().find(x => x.id === id && (!who || x.p === who));
  return { api, packets, clients, clock, last, saves: () => saves };
}
function read(b) {
  let p = 0;
  const take = n => { const at = p; p += n; return at; };
  return { u8: () => b.readUInt8(take(1)), u16: () => b.readUInt16BE(take(2)), i32: () => b.readInt32BE(take(4)),
    u32: () => b.readUInt32BE(take(4)), f64: () => b.readDoubleBE(take(8)),
    str: () => { const n = b.readUInt16BE(take(2)), at = take(n); return b.toString('utf8', at, at + n); }, left: () => b.length - p };
}
const resultOf = p => { const r = read(p.b); return { op: r.u8(), code: r.u8(), id: r.i32(), done: r.u16(), left: r.u16(), total: r.u16(), unread: r.u16(), gifts: r.u16(), row: r.u8() }; };

test('mail reaches an offline player by name and shows up as unread at login', () => {
  const rx = role(2, 'Bình');
  const h = harness([role(1, 'An'), rx]);
  const id = h.api.sendTo('Bình', { from: 'Hệ thống', title: 'Quà', body: 'Chào', items: [{ id: POTION, count: 5 }], copper: 50 });
  assert.ok(id > 0);
  assert.equal(h.api.sendTo('Không Có', { title: 'x' }), 0);
  // Stored on the role, so it survives a JSON round trip (state.json and MySQL state_json alike).
  const saved = JSON.parse(JSON.stringify(rx));
  const ws = { ready: true, role: saved };
  const h2 = harness([saved], [ws]);
  h2.api.login(ws);
  const s = read(h2.last(S.Summary, ws).b);
  assert.deepEqual([s.u16(), s.u16(), s.u16(), s.u8(), s.u8(), s.u16()], [1, 1, 1, 1, 8, 100]);
  h2.api.handle(ws, C.List, body(w => w.u16(1).u8(8)));
  const page = read(h2.last(S.Page, ws).b);
  assert.deepEqual([page.u16(), page.u16(), page.u16(), page.u16(), page.u16(), page.u8()], [1, 1, 1, 1, 1, 1]);
  assert.equal(page.i32(), id);
  assert.equal(page.u8(), FLAG.Gift | FLAG.System);
  assert.equal(page.str(), 'Hệ thống'); assert.equal(page.str(), 'Quà');
  page.u32(); page.u32();
  assert.equal(page.i32(), POTION);
});

test('online recipients get S New; reading marks read and sends the detail', () => {
  const rx = role(2, 'Bình'), ws = { ready: true, role: rx };
  const h = harness([rx], [ws]);
  const id = h.api.deliver(rx, { title: 'Tin', body: 'Nội dung', items: [{ id: SWORD, count: 1, dur: 3 }], gold: 7 });
  const n = read(h.last(S.New, ws).b);
  assert.equal(n.i32(), id); assert.equal(n.u8(), FLAG.Gift | FLAG.System);
  h.api.handle(ws, C.Read, body(w => w.i32(id)));
  const d = read(h.last(S.Detail, ws).b);
  assert.equal(d.i32(), id); assert.equal(d.u8() & FLAG.Read, FLAG.Read);
  d.str(); d.str(); assert.equal(d.str(), 'Nội dung'); d.u32(); d.u32();
  assert.equal(d.f64(), 0); assert.equal(d.i32(), 7); assert.equal(d.i32(), 0); d.f64(); assert.equal(d.u8(), 0);
  assert.equal(d.u8(), 1); assert.equal(d.i32(), SWORD); assert.equal(d.i32(), 1); assert.equal(d.u8(), 0);
  assert.equal(d.i32(), 0); assert.equal(d.u8(), 0); assert.equal(d.u8(), 0); assert.equal(d.u16(), 0);
  assert.equal(d.left(), 0);
  h.api.handle(ws, C.Read, body(w => w.i32(999)));
  assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.Gone);
});

test('claiming pays once; a second claim and a full bag give nothing', () => {
  const full = Array.from({ length: 30 }, (_, i) => ({ slot: 100 + i, id: SWORD, count: 1 }));
  const rx = role(2, 'Bình', full), ws = { ready: true, role: rx };
  const h = harness([rx], [ws]);
  const id = h.api.deliver(rx, { items: [{ id: SWORD, count: 1, dur: 3 }], copper: 500 });
  h.api.handle(ws, C.Claim, body(w => w.i32(id)));
  let r = resultOf(h.last(S.Result, ws));
  assert.equal(r.code, CODE.BagFull);
  assert.equal(rx.copper, 1000, 'no money without the items: claims are all-or-nothing');
  assert.equal(rx.inventory.slots.length, 30);
  rx.inventory.slots.pop();
  h.api.handle(ws, C.Claim, body(w => w.i32(id)));
  r = resultOf(h.last(S.Result, ws));
  assert.equal(r.code, CODE.OK); assert.equal(r.row & FLAG.Claimed, FLAG.Claimed);
  assert.equal(rx.copper, 1500);
  assert.equal(rx.inventory.slots.filter(it => it.dur === 3).length, 1);
  for (let i = 0; i < 3; i++) {
    h.api.handle(ws, C.Claim, body(w => w.i32(id)));
    assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.NoGift);
    h.api.handle(ws, C.ClaimItem, body(w => w.i32(id).u8(0)));
    h.api.handle(ws, C.ClaimAll, Buffer.alloc(0));
    h.api.handle(ws, C.ClaimMany, body(w => w.u8(2).i32(id).i32(id)));
  }
  assert.equal(rx.copper, 1500);
  assert.equal(rx.inventory.slots.length, 30);
});

test('claim one line at a time, then the rest', () => {
  const rx = role(2, 'Bình'), ws = { ready: true, role: rx };
  const h = harness([rx], [ws]);
  const id = h.api.deliver(rx, { items: [{ id: POTION, count: 2 }, { id: SWORD, count: 1 }], copper: 10 });
  h.api.handle(ws, C.ClaimItem, body(w => w.i32(id).u8(1)));
  assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.OK);
  h.api.handle(ws, C.ClaimItem, body(w => w.i32(id).u8(1)));
  assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.NoGift, 'a line is claimed once');
  const m = h.api.box(rx).list[0];
  assert.equal(m.gotLines, 2); assert.equal(m.flags & FLAG.Claimed, 0);
  h.api.handle(ws, C.Claim, body(w => w.i32(id)));
  assert.equal(m.flags & FLAG.Claimed, FLAG.Claimed);
  assert.equal(rx.inventory.slots.filter(it => it.id === SWORD).length, 1);
  assert.equal(rx.inventory.slots.filter(it => it.id === POTION).reduce((n, it) => n + it.count, 0), 2);
  assert.equal(rx.copper, 1010);
});

test('delete asks before dropping a gift; bulk read, claim and delete', () => {
  const rx = role(2, 'Bình'), ws = { ready: true, role: rx };
  const h = harness([rx], [ws]);
  const gift = h.api.deliver(rx, { title: 'quà', copper: 1 });
  const plain = h.api.deliver(rx, { title: 'tin' });
  const gift2 = h.api.deliver(rx, { title: 'quà 2', items: [{ id: POTION, count: 1 }] });
  h.api.handle(ws, C.Delete, body(w => w.i32(gift).u8(0)));
  assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.NeedConfirm);
  assert.equal(h.api.box(rx).list.length, 3);
  h.api.handle(ws, C.DeleteMany, body(w => w.u8(0).u8(2).i32(gift).i32(plain)));
  assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.NeedConfirm);
  h.api.handle(ws, C.ReadAll, Buffer.alloc(0));
  assert.equal(resultOf(h.last(S.Result, ws)).done, 3);
  h.api.handle(ws, C.DeleteRead, Buffer.alloc(0));
  let r = resultOf(h.last(S.Result, ws));
  assert.equal(r.done, 1, 'only the read mail without a gift goes');
  assert.equal(r.total, 2);
  h.api.handle(ws, C.ClaimAll, Buffer.alloc(0));
  r = resultOf(h.last(S.Result, ws));
  assert.equal(r.op, OP.ClaimAll); assert.equal(r.done, 2); assert.equal(r.gifts, 0);
  assert.equal(rx.copper, 1001);
  h.api.handle(ws, C.Delete, body(w => w.i32(gift2).u8(0)));
  assert.equal(resultOf(h.last(S.Result, ws)).code, CODE.OK, 'claimed mail deletes without asking');
  h.api.handle(ws, C.DeleteMany, body(w => w.u8(1).u8(1).i32(gift)));
  assert.equal(h.api.box(rx).list.length, 0);
});

test('a full box makes room from claimed mail and never drops attachments; old mail expires', () => {
  const rx = role(2, 'Bình'), clock = { t: Date.parse('2026-12-01T00:00:00Z') };
  const h = harness([rx], [], clock);
  for (let i = 0; i < 100; i++) h.api.deliver(rx, { title: 'quà ' + i, copper: 1 });
  h.api.deliver(rx, { title: 'thêm', copper: 1 });
  assert.equal(h.api.box(rx).list.length, 101, 'gift mail is kept past the box size');
  h.api.deliver(rx, { title: 'tin' });
  clock.t += 31 * 86400000;
  h.api.deliver(rx, { title: 'mới' });
  assert.equal(h.api.box(rx).list.filter(m => m.title === 'tin').length, 0, 'expired mail with nothing to claim is purged');
  assert.equal(h.api.box(rx).list.filter(m => m.title.startsWith('quà')).length, 100);
});

test('malformed mail bodies close the socket', () => {
  const rx = role(2, 'Bình'), ws = { ready: true, role: rx };
  const h = harness([rx], [ws]);
  assert.throws(() => h.api.handle(ws, C.List, Buffer.alloc(2)));
  assert.throws(() => h.api.handle(ws, C.Read, Buffer.alloc(5)));
  assert.throws(() => h.api.handle(ws, C.ClaimMany, Buffer.from([2, 0, 0, 0, 1])));
  assert.throws(() => h.api.handle(ws, C.ClaimAll, Buffer.alloc(1)));
  assert.equal(h.api.handle(ws, 2410, Buffer.alloc(0)), false);
});
