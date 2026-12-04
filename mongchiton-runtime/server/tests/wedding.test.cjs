const { test } = require('node:test'), assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const create = require('../src/gameplay/wedding.cjs');
const data = require('../../resolved-data/client-data/wedding.json');

const body = fn => { const w = new Writer(); fn?.(w); return w.bytes(); };
function read(b) {
  let p = 0;
  const take = n => { const at = p; p += n; return at; };
  return { u8: () => b.readUInt8(take(1)), u16: () => b.readUInt16BE(take(2)),
    i32: () => b.readInt32BE(take(4)), f64: () => b.readDoubleBE(take(8)),
    str: () => { const n = b.readUInt16BE(take(2)), at = take(n); return b.toString('utf8', at, at + n); },
    left: () => b.length - p };
}
function peer(id, name, extra = {}) {
  return { ready: true, role: { id, name, level: 60, sex: id % 2 === 1 ? 0 : 1, party: 1, head: 10,
    scene: 20001, x: 5, y: 6, copper: 10_000_000, points: [1, 2, 3, 4], known: {},
    inventory: { pages: 1, slots: [] }, ...extra } };
}
function harness(peers, opts = {}) {
  const packets = [], granted = [];
  const api = create({
    send: (p, id, fn) => packets.push({ p, id, b: body(fn) }),
    clients: new Set(peers), roles: () => peers.map(p => p.role), save: () => {},
    scenes: new Map([[20001, { id: 20001, name: 'Tân Thủ Thôn' }]]),
    stats: () => ({ hp: 1000, mp: 500, atk: 100, def: 50, crit: 3, dodge: 4 }),
    grant: (r, id, n) => { granted.push([r.id, id, n]); r.inventory.slots.push({ slot: 100 + r.inventory.slots.length, id, count: n }); return true; },
    ...opts,
  });
  const last = (id, who) => [...packets].reverse().find(x => x.id === id && (!who || x.p === who));
  return { api, packets, granted, last };
}
// S 898, the client `h` reader in src/chunk-NDEAGGZK.js.
function parseSelf(b) {
  const q = read(b);
  const out = { spouseId: q.i32(), spouseName: q.str(), jade: q.i32(), showJade: q.i32(),
    favor: q.i32(), flags: q.u8(), cooldownMs: q.i32(), skills: [] };
  for (let n = q.u8(); n > 0; n--) out.skills.push(q.i32());
  out.husband = q.str(); out.wife = q.str(); out.at = q.f64(); out.head = q.u8();
  out.left = q.left();
  return out;
}
const JADE = data.jades[0], BETTER = data.jades[2];
const carry = (p, id) => p.role.inventory.slots.push({ slot: 100 + p.role.inventory.slots.length, id, count: 1 });

test('the jade shop and purchase use the captured jades table', () => {
  const a = peer(1, 'A');
  const { api, last, granted } = harness([a]);
  api.handle(a, 882, Buffer.alloc(0));
  const q = read(last(883, a).b);
  assert.equal(q.u8(), data.jades.length);
  assert.equal(q.i32(), JADE.id); assert.equal(q.i32(), JADE.price);
  assert.equal(q.i32(), JADE.skill1); assert.equal(q.i32(), JADE.skill2);
  assert.equal(q.i32(), JADE.good1); assert.equal(q.i32(), JADE.good2);

  api.handle(a, 884, body(w => w.i32(JADE.id)));
  assert.deepEqual(granted, [[1, JADE.id, 1]]);
  assert.equal(a.role.copper, 10_000_000 - JADE.price);
  a.role.copper = 0;
  api.handle(a, 884, body(w => w.i32(BETTER.id)));
  assert.equal(granted.length, 1, 'no copper, no jade');
  api.handle(a, 884, body(w => w.i32(1)));
  assert.equal(granted.length, 1, 'a non-jade item id is refused');
});

test('proposal needs a carried jade and consent, then both sides are married', () => {
  const a = peer(1, 'Chàng'), b = peer(2, 'Nàng');
  const { api, last, granted } = harness([a, b]);
  api.handle(a, 880, body(w => w.i32(2)));
  const card = read(last(881, a).b);
  assert.equal(card.i32(), 2); card.u8(); assert.equal(card.str(), 'Nàng');

  api.handle(a, 885, body(w => w.i32(2).i32(JADE.id)));
  assert.equal(last(886, b), undefined, 'without the jade in the bag nothing is sent');
  carry(a, JADE.id);
  api.handle(a, 885, body(w => w.i32(2).i32(JADE.id)));
  const affirm = read(last(886, b).b);
  assert.equal(affirm.i32(), 1); affirm.u8(); assert.equal(affirm.str(), 'Chàng');
  affirm.u16(); affirm.str(); affirm.u8();
  assert.equal(affirm.i32(), JADE.id, 'the affirm card carries the jade row');
  assert.equal(affirm.i32(), JADE.skill1); assert.equal(affirm.i32(), JADE.skill2);
  assert.equal(affirm.i32(), JADE.good1); assert.equal(affirm.i32(), JADE.good2);
  assert.ok(affirm.u16() > 0, 'a countdown in seconds');

  api.handle(b, 887, body(w => w.i32(1).i32(JADE.id).u8(0)));
  assert.equal(api.state(b.role).spouse, 0, 'refusal leaves both single');
  api.handle(a, 885, body(w => w.i32(2).i32(JADE.id)));
  api.handle(b, 887, body(w => w.i32(1).i32(JADE.id).u8(1)));
  assert.equal(api.state(a.role).spouse, 2);
  assert.equal(api.state(b.role).spouse, 1);
  assert.equal(api.state(a.role).husband, 'Chàng');
  assert.equal(api.state(a.role).wife, 'Nàng');
  assert.ok(!a.role.inventory.slots.some(it => it.id === JADE.id), 'the pair jade is consumed');
  assert.ok(granted.some(g => g[0] === 1 && g[1] === JADE.good1), 'sex 0 keeps the left half');
  assert.ok(granted.some(g => g[0] === 2 && g[1] === JADE.good2), 'sex 1 keeps the right half');

  const success = read(last(888, b).b);
  assert.equal(success.u8(), 10); assert.equal(success.str(), 'Chàng'); assert.equal(success.u8(), 10);
  assert.deepEqual(parseSelf(last(898, a).b).skills, [JADE.skill1, JADE.skill2],
    'a grade 1 jade only carries its own Song Phi / Liên Chi tier');
});

test('Self and Info match the client h / N readers', () => {
  const a = peer(1, 'Chàng'), b = peer(2, 'Nàng');
  const { api, last } = harness([a, b]);
  api.marry(a.role, b.role, BETTER.id);
  api.handle(a, 889, Buffer.alloc(0));
  const self = parseSelf(last(898, a).b);
  assert.equal(self.spouseId, 2); assert.equal(self.spouseName, 'Nàng');
  assert.equal(self.jade, BETTER.id); assert.equal(self.showJade, BETTER.good1);
  assert.equal(self.favor, 0, 'favor starts at zero');
  assert.equal(self.flags & 1, 1, 'the spouse is online');
  assert.equal(self.cooldownMs, 0, 'no Song Phi cooldown pending');
  assert.ok(self.skills.includes(6001) && self.skills.includes(BETTER.skill1) && self.skills.includes(BETTER.skill2));
  assert.equal(self.husband, 'Chàng'); assert.equal(self.wife, 'Nàng');
  assert.ok(self.at > 0, 'marriedAt'); assert.equal(self.head, 10);
  assert.equal(self.left, 0, 'the Self body is fully consumed');

  const info = read(last(890, a).b);
  assert.equal(info.i32(), BETTER.id); assert.equal(info.u8(), 2, 'tag 2 carries the spouse block');
  assert.equal(info.i32(), 2); assert.equal(info.str(), 'Nàng'); assert.equal(info.u16(), 60);
  assert.equal(info.u8(), 1); assert.equal(info.u8(), 10); assert.equal(info.str(), '');
  assert.equal(info.str(), 'Chàng');
  info.f64(); info.f64();
  assert.equal(info.i32(), 1000); assert.equal(info.i32(), 1000);
  assert.equal(info.i32(), 100); assert.equal(info.i32(), 50);
  assert.equal(info.f64(), 3); assert.equal(info.f64(), 4);
  assert.equal(info.i32(), BETTER.good2, 'the spouse shows its own half');
  assert.equal(info.i32(), 20001); assert.equal(info.str(), 'Tân Thủ Thôn');
  assert.deepEqual([info.f64(), info.f64(), info.f64(), info.f64()], [1, 2, 3, 4]);
  assert.equal(info.left(), 0, 'the Info body is fully consumed');
});

test('whispers mirror to both sides with per-viewer authorship and delete together', () => {
  const a = peer(1, 'Chàng'), b = peer(2, 'Nàng');
  const { api, last, packets } = harness([a, b]);
  api.marry(a.role, b.role, JADE.id);
  api.handle(a, 891, body(w => w.u8(0)));
  assert.equal(last(892, a).b[0], 0, 'op 0 asks the client to open the input window');

  api.handle(a, 891, body(w => w.u8(1).str('  nhớ em  ')));
  const mine = read(last(892, a).b); assert.equal(mine.u8(), 1);
  mine.f64(); assert.equal(mine.u8(), 1, 'the author sees who = 1');
  const id = mine.i32(); assert.equal(mine.str(), 'nhớ em');
  const theirs = read(packets.filter(x => x.id === 892 && x.p === b).at(-1).b);
  theirs.u8(); theirs.f64(); assert.equal(theirs.u8(), 2, 'the partner sees who = 2');

  api.handle(a, 889, Buffer.alloc(0));
  const list = read(last(892, a).b);
  assert.equal(list.u8(), 3); assert.equal(list.u8(), 1);

  api.handle(b, 891, body(w => w.u8(2).i32(id)));
  assert.deepEqual(api.state(a.role).whispers, []);
  assert.deepEqual(api.state(b.role).whispers, []);
  const del = read(last(892, a).b); assert.equal(del.u8(), 2); assert.equal(del.i32(), id);
});

test('jade swap only moves up a grade and leaves a reclaimable half', () => {
  const a = peer(1, 'Chàng'), b = peer(2, 'Nàng');
  const { api, last, granted } = harness([a, b]);
  api.marry(a.role, b.role, JADE.id);
  api.handle(a, 893, body(w => w.u8(0).i32(0)));
  const cur = read(last(894, a).b); assert.equal(cur.u8(), 0); assert.equal(cur.i32(), JADE.id);

  api.handle(a, 893, body(w => w.u8(1).i32(BETTER.id)));
  assert.equal(api.state(a.role).swap, 0, 'the jade must be carried first');
  carry(a, BETTER.id);
  api.handle(a, 893, body(w => w.u8(1).i32(JADE.id)));
  assert.equal(api.state(a.role).swap, 0, 'the same grade is not an upgrade');
  api.handle(a, 893, body(w => w.u8(1).i32(BETTER.id)));
  assert.equal(api.state(a.role).swap, BETTER.id);

  api.handle(a, 893, body(w => w.u8(2).i32(BETTER.id)));
  assert.equal(api.state(a.role).jade, BETTER.id);
  assert.equal(api.state(b.role).jade, BETTER.id);
  assert.equal(api.state(a.role).reclaim, JADE.good1);
  assert.equal(api.state(b.role).reclaim, JADE.good2);
  assert.ok(granted.some(g => g[0] === 1 && g[1] === BETTER.good1));
  const done = read(last(894, a).b); assert.equal(done.u8(), 2); assert.equal(done.i32(), 0);
  assert.equal(parseSelf(last(898, a).b).flags & 4, 4, 'the Self flags byte offers the reclaim');

  api.handle(a, 893, body(w => w.u8(3).i32(0)));
  assert.equal(api.state(a.role).reclaim, 0);
  assert.ok(granted.some(g => g[0] === 1 && g[1] === JADE.good1 && g[2] === 1));
});

test('divorce: letter needs consent, the forced one charges the captured fee', () => {
  const a = peer(1, 'Chàng'), b = peer(2, 'Nàng');
  const { api, last } = harness([a, b]);
  api.marry(a.role, b.role, JADE.id);
  api.handle(a, 895, body(w => w.u8(0)));
  assert.equal(last(896, b).b[0], 1, 'the spouse is asked');
  api.handle(b, 895, body(w => w.u8(2).u8(0)));
  assert.equal(api.state(a.role).spouse, 2, 'a refusal keeps the marriage');
  api.handle(a, 895, body(w => w.u8(0)));
  api.handle(b, 895, body(w => w.u8(2).u8(1)));
  assert.equal(api.state(a.role).spouse, 0);
  assert.equal(api.state(b.role).spouse, 0);
  assert.equal(api.state(a.role).reclaim, JADE.good1);
  assert.equal(last(896, a).b[0], 0, 'both sides are told the marriage ended');
  assert.equal(a.role.known[6001], undefined, 'the couple skills are taken back');

  const c = peer(3, 'Chàng2'), d = peer(4, 'Nàng2');
  const two = harness([c, d]);
  two.api.marry(c.role, d.role, JADE.id);
  c.role.copper = data.divorceFee - 1;
  two.api.handle(c, 895, body(w => w.u8(1)));
  assert.equal(two.api.state(c.role).spouse, 4, 'not enough copper, still married');
  c.role.copper = data.divorceFee;
  two.api.handle(c, 895, body(w => w.u8(1)));
  assert.equal(c.role.copper, 0);
  assert.equal(two.api.state(c.role).spouse, 0);
});

test('Song Phi needs the learned tier, a live spouse, a warp hook and its 40 s cooldown', () => {
  const a = peer(1, 'Chàng'), b = peer(2, 'Nàng');
  const warps = [];
  const { api, last } = harness([a, b], { warp: (ws, scene, x, y) => (warps.push([ws.role.id, scene, x, y]), true) });
  api.marry(a.role, b.role, BETTER.id);
  api.handle(a, 897, body(w => w.i32(6107)));
  assert.deepEqual(warps, [], 'an unlearned Song Phi tier is refused');
  api.handle(a, 897, body(w => w.i32(BETTER.skill1)));
  assert.deepEqual(warps, [[1, 20001, 5, 6]]);
  // Real clock: a loaded machine can tick a few ms between the cast and the Self packet.
  const cooldownMs = parseSelf(last(898, a).b).cooldownMs;
  assert.ok(cooldownMs <= 40000 && cooldownMs > 39500, `the Self cooldownMs is the captured 40 s (got ${cooldownMs})`);
  api.handle(a, 897, body(w => w.i32(BETTER.skill1)));
  assert.equal(warps.length, 1, 'the cooldown blocks the second cast');
});

test('couple skills need both the character level and the jade grade', () => {
  const a = peer(1, 'Chàng', { level: 30 }), b = peer(2, 'Nàng', { level: 30 });
  const { api } = harness([a, b]);
  api.marry(a.role, b.role, data.jades[0].id);
  assert.deepEqual(api.coupleSkills(a.role).filter(id => id < 6100), [],
    'grade 1 is below the "cấp 3" the Phong Vũ Đồng Chu tooltip asks for');
  api.divorce(a.role);
  api.marry(a.role, b.role, data.jades[2].id);
  assert.deepEqual(api.coupleSkills(a.role).filter(id => id < 6100), [6001]);
  a.role.level = 60;
  assert.deepEqual(api.coupleSkills(a.role).filter(id => id < 6100), [6001],
    'level 60 still needs a grade 6 jade for Hợp Bích');
  api.divorce(a.role);
  api.marry(a.role, b.role, data.jades[5].id);
  assert.deepEqual(api.coupleSkills(a.role).filter(id => id < 6100), [6001, 6002, 6003, 6004]);
});

test('malformed bodies close the socket and foreign packets pass through', () => {
  const a = peer(1, 'A');
  const { api } = harness([a]);
  assert.throws(() => api.handle(a, 889, Buffer.alloc(1)), /length/);
  assert.throws(() => api.handle(a, 880, Buffer.alloc(3)), /length/);
  assert.throws(() => api.handle(a, 893, body(w => w.u8(0))), /length/);
  assert.equal(api.handle(a, 881, Buffer.alloc(0)), false, 'outbound ids are not handled');
  assert.equal(api.handle(a, 370, Buffer.alloc(0)), false);
});
