// Vạn Bảo Các (gem-appraisal betting), newer build 29ee050459b0 (C 0xbfe, S 0xbff/0xc00/0xc01).
// Pure test: S bodies parsed exactly as the client readers Vtt/ztt (inline in main.js). Note: the real
// ids are 0xbfe-0xc01, not the delta doc's 0xc4f-0xc51 (those are m-tinh-linh).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const makeVanBao = require('../src/gameplay/van-bao.cjs');
const rules = require('../data/van-bao.json');

function setup() {
  const sent = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ id, body: w.bytes() }); };
  const vb = makeVanBao({ send, save: () => {} });
  const ws = { ready: true, role: { id: 2, inventory: { slots: [] }, wallet: { gold: 0, locked: 0 } } };
  return { vb, ws, sent, last: (id) => sent.filter(p => p.id === id).at(-1) };
}
function give(ws, id, count) { ws.role.inventory.slots.push({ slot: 100 + ws.role.inventory.slots.length, id, count }); }
// S 0xbff Info (reader Vtt)
function parseInfo(b) {
  let o = 0; const left = b.readInt32BE(o); o += 4; const price = b.readInt32BE(o); o += 4; const token = b.readInt32BE(o); o += 4;
  const gn = b[o++]; const groups = [];
  for (let g = 0; g < gn; g++) {
    const mult = b.readUInt16BE(o) / 10; o += 2; const cn = b[o++]; const cells = [];
    for (let c = 0; c < cn; c++) {
      const gemN = b[o++]; const gems = [];
      for (let k = 0; k < gemN; k++) { gems.push(b.readInt32BE(o)); o += 4; }
      const mine = b.readInt32BE(o); o += 4; cells.push({ gems, mine });
    }
    groups.push({ mult, cells });
  }
  assert.equal(o, b.length, 'S 0xbff fully consumed');
  return { left, price, token, groups };
}
// S 0xc01 Reveal (reader ztt): i32 gem, u32 mob
function parseReveal(b) { assert.equal(b.length, 8); return { gem: b.readInt32BE(0), mob: b.readUInt32BE(4) }; }

test('login is dormant with no open round', () => {
  const s = setup();
  s.vb.login(s.ws);
  assert.equal(s.sent.length, 0);
});

test('info (op1) round-trips the reward groups, price, token count and left=-1', () => {
  const s = setup();
  give(s.ws, rules.token, 7);
  s.vb.handle(s.ws, 0xbfe, Buffer.from([1]));
  const info = parseInfo(s.last(0xbff).body);
  assert.equal(info.left, -1, 'no round open yet');
  assert.equal(info.price, rules.price);
  assert.equal(info.token, 7);
  assert.equal(info.groups.length, rules.groups.length);
  assert.equal(info.groups[0].mult, rules.groups[0].mult);
});

test('submit (op2) spends Giám Bảo Lệnh, opens a round and records the pick', () => {
  const s = setup();
  give(s.ws, rules.token, 10);
  // pick: group 0, cell 0, 3 lệnh
  const body = Buffer.alloc(2 + 6); body[0] = 2; body[1] = 1; body[2] = 0; body[3] = 0; body.writeInt32BE(3, 4);
  s.vb.handle(s.ws, 0xbfe, body);
  assert.equal(s.last(0xc00).body[0], 1, 'submit ack ok');
  const left = s.ws.role.inventory.slots.filter(it => it.id === rules.token).reduce((a, it) => a + it.count, 0);
  assert.equal(left, 7, '3 lệnh spent');
  // info now shows mine=3 on that cell and a positive left time
  s.vb.handle(s.ws, 0xbfe, Buffer.from([1]));
  const info = parseInfo(s.last(0xbff).body);
  assert.ok(info.left > 0);
  assert.equal(info.groups[0].cells[0].mine, 3);
});

test('submit without enough lệnh is refused (ack=0)', () => {
  const s = setup();
  const body = Buffer.alloc(2 + 6); body[0] = 2; body[1] = 1; body[2] = 0; body[3] = 0; body.writeInt32BE(3, 4);
  s.vb.handle(s.ws, 0xbfe, body);
  assert.equal(s.last(0xc00).body[0], 0);
});

test('when the round timer expires the server reveals a gem and resolves picks', () => {
  const s = setup();
  give(s.ws, rules.token, 10);
  const body = Buffer.alloc(2 + 6); body[0] = 2; body[1] = 1; body[2] = 0; body[3] = 0; body.writeInt32BE(2, 4);
  s.vb.handle(s.ws, 0xbfe, body);
  // fast-forward past the round
  s.ws.role.vanbao.startedAt = Date.now() - rules.roundMs - 1;
  s.vb.tick(s.ws);
  const rev = parseReveal(s.last(0xc01).body);
  assert.ok(rev.gem >= 0);
  assert.equal(s.ws.role.vanbao.picks.length, 0, 'round reset after reveal');
});

test('a winning pick locks a TPoint reward (price * lệnh * mult)', () => {
  const s = setup();
  give(s.ws, rules.token, 10);
  // bet on group 1 cell 0 (single gem, mult from rules)
  const gem = rules.groups[1].cells[0].gems[0];
  const body = Buffer.alloc(2 + 6); body[0] = 2; body[1] = 1; body[2] = 1; body[3] = 0; body.writeInt32BE(1, 4);
  s.vb.handle(s.ws, 0xbfe, body);
  // Force the reveal to land on that gem by stubbing Math.random to 0 (first gem of ALL_GEMS)...
  // instead, directly drive reveal and check: run reveal until gem matches (deterministic enough).
  s.ws.role.vanbao.startedAt = Date.now() - rules.roundMs - 1;
  // Re-seat the pick (tick may already have resolved); place a fresh pick and reveal repeatedly.
  let locked = 0;
  for (let attempt = 0; attempt < 200 && locked === 0; attempt++) {
    if (!s.ws.role.vanbao.picks.length) {
      give(s.ws, rules.token, 1);
      const b2 = Buffer.alloc(2 + 6); b2[0] = 2; b2[1] = 1; b2[2] = 1; b2[3] = 0; b2.writeInt32BE(1, 4);
      s.vb.handle(s.ws, 0xbfe, b2);
      s.ws.role.vanbao.startedAt = Date.now() - rules.roundMs - 1;
    }
    s.vb.tick(s.ws);
    locked = s.ws.role.wallet.locked;
  }
  assert.ok(locked > 0, 'eventually a winning reveal locked TPoint');
  assert.equal(locked % (rules.price * rules.groups[1].mult), 0, 'reward = price * lệnh * mult');
});
