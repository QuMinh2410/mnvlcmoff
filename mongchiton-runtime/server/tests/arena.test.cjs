const test = require('node:test');
const assert = require('node:assert/strict');
const { Writer } = require('../src/network/codec.cjs');
const factory = require('../src/gameplay/arena.cjs');

// A reader shaped like the client's: the readers in chunk-YGQD45YV.js consume these layouts.
function read(buffer) {
  let p = 0;
  const take = n => { assert.ok(p + n <= buffer.length, 'short packet'); const at = p; p += n; return at; };
  return {
    u8: () => buffer.readUInt8(take(1)),
    i16: () => buffer.readInt16BE(take(2)),
    u16: () => buffer.readUInt16BE(take(2)),
    i32: () => buffer.readInt32BE(take(4)),
    u32: () => buffer.readUInt32BE(take(4)),
    f64: () => buffer.readDoubleBE(take(8)),
    str: () => { const n = buffer.readUInt16BE(take(2)); return buffer.toString('utf8', take(n), p); },
    get left() { return buffer.length - p; },
  };
}

// The open hours come from arena.json; pick a timestamp inside the 09:00-12:00 window.
const openTime = () => { const d = new Date(2026, 0, 5, 10, 0, 0); return d.getTime(); };
const closedTime = () => { const d = new Date(2026, 0, 5, 20, 0, 0); return d.getTime(); };

function harness(count = 6, overrides = {}) {
  const roleList = [];
  const clients = new Set();
  const sent = [];
  let clock = openTime();
  for (let i = 0; i < count; i++) {
    const role = { id: 100 + i, name: 'Khach' + i, level: 30, party: 1, head: 2, scene: 1001, x: 10, y: 10,
      copper: 0, exp: 0, zhenqi: { now: 0, max: 1000000 },
      inventory: { pages: 1, slots: [{ slot: 100, id: 900001, count: 5 }] } };
    roleList.push(role);
    clients.add({ ready: true, role });
  }
  const api = factory({
    send: (ws, id, fn) => { const w = new Writer(); fn(w); sent.push({ ws, id, body: w.bytes() }); },
    clients,
    roles: () => roleList,
    save: () => {},
    writeItem: (w, it) => w.i16(it.slot).i32(it.id).i32(it.count || 1).u8(0).u8(1).i32(it.dur || 0)
      .u8(0).u8(0).u8(0).i32(it.durMax || 0).u8(0).u8(0).u8(0).u8(0),
    transfer: (ws, scene) => { ws.role.scene = scene; return true; },
    now: () => clock,
    options: overrides,
  });
  return {
    api, sent, clients, roles: roleList,
    peers: [...clients],
    advance: ms => { clock += ms; },
    set: t => { clock = t; },
    now: () => clock,
    of: (ws, id) => sent.filter(m => m.ws === ws && m.id === id),
    last: (ws, id) => { const rows = sent.filter(m => m.ws === ws && m.id === id); return rows[rows.length - 1]; },
    clear: () => { sent.length = 0; },
  };
}

const u8 = v => Buffer.from([v]);
const i16 = v => { const b = Buffer.alloc(2); b.writeInt16BE(v); return b; };
const bagMove = (from, where, to) => Buffer.concat([i16(from), u8(where), i16(to)]);

test('opcode table matches the recovered client maps', () => {
  assert.deepEqual(factory.SIZES, { 900: 1, 901: 2, 902: 4, 903: 4, 904: 0, 905: 1, 906: 0, 908: 0, 909: 0, 910: 5 });
  assert.deepEqual(factory.HOURS, [[60, 120], [540, 720], [840, 1020], [1350, 1410]]);
});

test('unknown packets fall through and bad bodies are rejected', () => {
  const h = harness(1);
  const ws = h.peers[0];
  assert.equal(h.api.handle(ws, 501, Buffer.alloc(0)), false);
  assert.equal(h.api.handle(ws, 907, Buffer.alloc(0)), true, 'Top10 is declared by the client but never sent');
  assert.throws(() => h.api.handle(ws, 905, Buffer.alloc(0)), /arena packet length/);
  assert.throws(() => h.api.handle(ws, 910, Buffer.alloc(4)), /arena packet length/);
});

test('S932 rank board and S933 my-rank follow the Ji reader', () => {
  const h = harness(3);
  h.roles[0].arena = { week: 0, prestige: 0 };
  h.api.state(h.roles[0]).prestige = 40;
  h.api.state(h.roles[1]).prestige = 90;
  h.api.state(h.roles[2]).prestige = 0;
  const ws = h.peers[0];
  assert.equal(h.api.handle(ws, 905, u8(1)), true);
  const r = read(h.last(ws, 932).body);
  assert.equal(r.u8(), 1, 'pages');
  assert.equal(r.u8(), 2, 'my rank: 90 beats 40');
  const rows = r.u8();
  assert.equal(rows, 3);
  const first = { id: r.i32(), name: r.str(), score: r.i32(), rank: r.i16() };
  assert.deepEqual(first, { id: 101, name: 'Khach1', score: 90, rank: 1 });
  assert.equal(h.api.handle(ws, 906, Buffer.alloc(0)), true);
  const my = read(h.last(ws, 933).body);
  assert.equal(my.u8(), 1, 'onRank');
  assert.equal(my.u8(), 2, 'Thông Tím per day');
  const none = h.peers[2];
  h.api.handle(none, 906, Buffer.alloc(0));
  const off = read(h.last(none, 933).body);
  assert.equal(off.u8(), 0, 'zero prestige is not on the board');
  assert.equal(off.u8(), 0);
});

test('C908/C909/C910 drive the cross-server bag (slots 400..429)', () => {
  const h = harness(1);
  const ws = h.peers[0];
  h.api.handle(ws, 908, Buffer.alloc(0));
  let r = read(h.last(ws, 934).body);
  assert.equal(r.u8(), 1, 'line');
  assert.equal(r.f64(), 0, 'exp');
  assert.equal(r.i32(), 0, 'prestige');
  assert.equal(r.i32(), 0, 'copper');
  assert.equal(r.i16(), 0, 'zhenqi');
  assert.equal(r.u16(), 0, 'items');
  assert.equal(read(h.last(ws, 936).body).i32(), 0, 'S936 prestige rides along');

  // Into the cross bag, then back out.
  assert.equal(h.api.handle(ws, 910, bagMove(100, 6, 0)), true);
  assert.equal(ws.role.inventory.slots.length, 0);
  assert.deepEqual(h.api.state(ws.role).bag.map(it => it.slot), [400]);
  r = read(h.last(ws, 934).body);
  r.u8(); r.f64(); r.i32(); r.i32(); r.i16();
  assert.equal(r.u16(), 1);
  assert.equal(r.i16(), 400, 'the client only keeps slots 400..429');
  assert.equal(r.i32(), 900001);

  assert.equal(h.api.handle(ws, 910, bagMove(400, 2, 0)), true);
  assert.equal(h.api.state(ws.role).bag.length, 0);
  assert.equal(ws.role.inventory.slots[0].slot, 100);

  // Claiming pays the package out into the role.
  Object.assign(h.api.state(ws.role).pending, { exp: 500, prestige: 7, copper: 90, zhenqi: 40 });
  h.api.handle(ws, 909, Buffer.alloc(0));
  assert.equal(ws.role.copper, 90);
  assert.equal(ws.role.zhenqi.now, 40);
  assert.equal(h.api.state(ws.role).prestige, 7);
  assert.deepEqual(h.api.state(ws.role).pending, { exp: 0, prestige: 0, copper: 0, zhenqi: 0 });
  assert.equal(read(h.last(ws, 936).body).i32(), 7);
});

test('registration is gated by level, open hours and the forced-exit lockout', () => {
  const h = harness(1);
  const ws = h.peers[0];
  ws.role.level = 5;
  h.api.handle(ws, 900, u8(1));
  assert.match(h.last(ws, 112).body.toString('utf8'), /cấp 20/);
  assert.equal(h.of(ws, 921).length, 0, 'no queue status while refused');

  ws.role.level = 30;
  h.set(closedTime());
  h.api.handle(ws, 900, u8(1));
  assert.match(h.last(ws, 112).body.toString('utf8'), /Chưa tới giờ/);

  h.set(openTime());
  h.api.state(ws.role).lockedUntil = h.now() + 600000;
  h.api.handle(ws, 900, u8(1));
  assert.match(h.last(ws, 112).body.toString('utf8'), /tự ý thoát trận/);

  h.api.state(ws.role).lockedUntil = 0;
  h.clear();
  h.api.handle(ws, 900, u8(1));
  const on = read(h.last(ws, 921).body);
  assert.equal(on.u8(), 1, 'S921 on');
  assert.ok(on.i16() >= 0, 'S921 carries the countdown only when on');
  // A second C900 cancels, and then the body is a bare u8 0.
  h.api.handle(ws, 900, u8(1));
  assert.equal(h.last(ws, 921).body.length, 1);
  assert.equal(h.last(ws, 921).body[0], 0);

  assert.equal(h.api.handle(ws, 900, u8(9)), true, 'a foreign activity kind is ignored');
});

test('full 3v3 flow: confirm, reply, countdown, team, HUD, kills, result', () => {
  const h = harness(6, { matchEvery: 0, warmup: 5, matchMs: 120000 });
  for (const ws of h.peers) h.api.handle(ws, 900, u8(1));
  h.api.tick();

  // S920 Confirm follows the Xi reader.
  const c = read(h.last(h.peers[0], 920).body);
  assert.equal(c.u8(), 1, 'kind');
  assert.equal(c.str(), 'Khach0', 'leader');
  assert.equal(c.i32(), 30, 'level');
  assert.equal(c.str(), '', 'guild');
  assert.equal(c.u8(), 1, 'party');
  assert.equal(c.u8(), 2, 'head');
  assert.equal(c.u8(), 6, 'roster');
  assert.deepEqual({ name: c.str(), level: c.i32(), party: c.u8(), state: c.u8() },
    { name: 'Khach0', level: 30, party: 1, state: 0 });

  // Everyone accepts (C901 = kind + agree).
  h.clear();
  for (const ws of h.peers) h.api.handle(ws, 901, Buffer.from([1, 1]));
  assert.equal(read(h.last(h.peers[0], 937).body).u8(), 5, 'S937 warmup countdown');

  h.advance(5000);
  h.api.tick();
  assert.equal(h.peers[0].role.scene, 20215, 'moved onto the 3v3 floor');
  assert.equal(read(h.last(h.peers[0], 929).body).u8(), 1, 'yellow');
  assert.equal(read(h.last(h.peers[1], 929).body).u8(), 2, 'blue');

  // S927 InfoPk follows Ui(reader, false): two Ot blocks, then remain/exp/qi.
  const info = read(h.last(h.peers[0], 927).body);
  const side = () => {
    const block = { score: info.i32(), objective: info.u8(), members: [] };
    for (let n = info.u8(); n > 0; n--)
      block.members.push({ name: info.str(), kills: info.i32(), deaths: info.i32(), online: info.u8() });
    return block;
  };
  const yellow = side(), blue = side();
  assert.deepEqual(yellow.members.map(m => m.name), ['Khach0', 'Khach2', 'Khach4']);
  assert.deepEqual(blue.members.map(m => m.name), ['Khach1', 'Khach3', 'Khach5']);
  assert.equal(yellow.score, 0);
  assert.ok(info.i16() > 0, 'remain');
  assert.equal(info.i32(), 1500, 'EXP per minute (local balance: 50 × level)');
  assert.equal(info.i32(), 150, 'chân khí per minute (local balance: 5 × level)');

  // Kills score for the killer's side only.
  assert.equal(h.api.kill(h.peers[0], h.peers[1]), true);
  assert.equal(h.api.kill(h.peers[0], h.peers[2]), false, 'friendly fire does not score');
  assert.equal(h.api.kill(h.peers[0], h.peers[1]), true);
  assert.equal(h.api.state(h.roles[0]).pending.prestige, 4, '2 DV per kill (local balance)');

  // A minute of arena time pays EXP and chân khí into the cross-server package.
  h.advance(60000);
  h.advance(0); h.api.tick();
  assert.equal(h.api.state(h.roles[0]).pending.exp, 1500);
  assert.equal(h.api.state(h.roles[0]).pending.zhenqi, 150);

  // Run the clock out: S928 ResultPk follows Wi(reader, false). The match is 120 s long,
  // so exactly two whole arena minutes are paid.
  h.clear();
  h.advance(120000);
  h.api.tick();
  const res = read(h.last(h.peers[0], 928).body);
  const rows = [];
  for (let n = res.u8(); n > 0; n--)
    rows.push({ name: res.str(), team: res.u8(), rate: res.i32(), kills: res.i32(), deaths: res.i32(), pad: res.u8() });
  assert.equal(rows.length, 6);
  assert.equal(rows[0].name, 'Khach0');
  assert.equal(rows[0].kills, 2);
  assert.equal(res.i32(), 2, 'yellow points');
  assert.equal(res.i32(), 0, 'blue points');
  assert.equal(res.u8(), 1, 'winner is yellow');
  assert.equal(res.u8(), 1, 'mine = win');
  assert.equal(res.f64(), 3000, 'exp this match: two paid minutes');
  res.f64(); res.f64();
  assert.equal(res.i32(), 300, 'chân khí this match');
  res.i32(); res.i32();
  assert.equal(res.i32(), 24, 'DV: 2 kills × 2 + 20 for the win (local balance)');
  assert.equal(res.i32(), 24, 'DV today');
  assert.ok(res.i32() > 0, 'daily DV cap');
  const loser = read(h.last(h.peers[1], 928).body);
  for (let n = loser.u8(); n > 0; n--) { loser.str(); loser.u8(); loser.i32(); loser.i32(); loser.i32(); loser.u8(); }
  loser.i32(); loser.i32(); loser.u8();
  assert.equal(loser.u8(), 0, 'mine = lose');
  assert.equal(h.api.state(h.roles[1]).pending.prestige, 8, 'consolation DV (local balance)');
  assert.equal(h.api.state(h.roles[0]).wins, 1);
  assert.equal(h.api.state(h.roles[1]).runs, 1);

  // C904 after the result closes the HUD (S929 team 0) and sends the player home.
  h.clear();
  h.api.handle(h.peers[0], 904, Buffer.alloc(0));
  assert.equal(read(h.last(h.peers[0], 929).body).u8(), 0);
  assert.equal(h.peers[0].role.scene, 1001);
  assert.equal(h.api.state(h.roles[0]).lockedUntil, 0, 'no lockout once the match is decided');
});

test('refusing cancels the offer and only the refuser leaves the queue', () => {
  const h = harness(6, { matchEvery: 0 });
  for (const ws of h.peers) h.api.handle(ws, 900, u8(1));
  h.api.tick();
  h.clear();
  h.api.handle(h.peers[3], 901, Buffer.from([1, 0]));
  assert.equal(h.last(h.peers[3], 921).body[0], 0, 'the refuser is dropped');
  assert.match(h.last(h.peers[0], 112).body.toString('utf8'), /Ghép đối thủ thất bại/);
  assert.equal(h.of(h.peers[0], 920).length, 0, 'the cancelled offer is not re-broadcast');
  h.advance(1000);
  h.api.tick();
  assert.equal(h.of(h.peers[0], 920).length, 0, 'five left in the queue cannot fill a 3v3');
});

test('an undecided exit costs the one-hour lockout', () => {
  const h = harness(6, { matchEvery: 0, warmup: 0 });
  for (const ws of h.peers) h.api.handle(ws, 900, u8(1));
  h.api.tick();
  for (const ws of h.peers) h.api.handle(ws, 901, Buffer.from([1, 1]));
  h.advance(300);
  h.api.tick();
  assert.equal(h.api.inArena(h.peers[0]), true);
  h.clear();
  h.api.handle(h.peers[0], 904, Buffer.alloc(0));
  assert.equal(h.api.state(h.roles[0]).lockedUntil, h.now() + 3600000);
  assert.equal(h.peers[0].role.scene, 1001, 'sent back where they came from');
  assert.equal(h.api.inArena(h.peers[0]), false);
  // The remaining yellow players keep the match alive.
  assert.equal(h.of(h.peers[1], 928).length, 0);
});

test('C902/C903 answer with a refusal because the flag battlefield is not hosted', () => {
  const h = harness(1);
  const ws = h.peers[0];
  assert.equal(h.api.handle(ws, 902, Buffer.alloc(4)), true);
  const r = read(h.last(ws, 923).body);
  assert.equal(r.u8(), 0, 'ok = 0, so the client reads the reason');
  assert.match(r.str(), /liên server/);
  assert.equal(h.api.handle(ws, 903, Buffer.alloc(4)), true);
  assert.equal(h.of(ws, 923).length, 2);
  assert.equal(h.of(ws, 926).length, 0, 'S926 Flags is never sent');
});

test('weekly reset clears DV Luận Kiếm but not the cross-server package', () => {
  const h = harness(1);
  const a = h.api.state(h.roles[0]);
  a.prestige = 55; a.wins = 3; a.runs = 4; a.pending.copper = 70;
  h.advance(8 * 86400000);
  const after = h.api.state(h.roles[0]);
  assert.equal(after.prestige, 0);
  assert.equal(after.wins, 0);
  assert.equal(after.runs, 0);
  assert.equal(after.pending.copper, 70, 'unclaimed earnings survive the weekly roll');
});

test('daily caps bound what one day can earn', () => {
  // perSide 1 so a match forms with two stub clients.
  const h = harness(2, { perSide: 1, matchEvery: 0, warmup: 0, dailyMatches: 1, matchMs: 60000 });
  for (const ws of h.peers) h.api.handle(ws, 900, u8(1));
  h.api.tick();
  for (const ws of h.peers) h.api.handle(ws, 901, Buffer.from([1, 1]));
  h.advance(300);
  h.api.tick();
  assert.equal(h.api.inArena(h.peers[0]), true);

  // dailyMatches 1 ⇒ swMax = winPrestige + killPrestige × perSide = 22.
  h.api.state(h.roles[0]).today.sw = 22;
  assert.equal(h.api.kill(h.peers[0], h.peers[1]), true);
  assert.equal(h.api.state(h.roles[0]).pending.prestige, 0, 'a capped day adds no DV');

  // The EXP cap works the same way: 1 match × 1 minute of EXP.
  h.api.state(h.roles[0]).today.exp = 1500;
  h.advance(60000);
  h.api.tick();
  assert.equal(h.api.state(h.roles[0]).pending.exp, 0);
  assert.equal(h.api.state(h.roles[1]).pending.exp, 1500, 'the other side is not capped');
});

test('logout clears the queue and forfeits a live match', () => {
  const h = harness(6, { matchEvery: 0, warmup: 0 });
  for (const ws of h.peers) h.api.handle(ws, 900, u8(1));
  h.api.logout(h.peers[5]);
  h.api.tick();
  assert.equal(h.of(h.peers[0], 920).length, 0, 'five queued cannot fill a 3v3');

  h.api.handle(h.peers[5], 900, u8(1));
  h.advance(1000);
  h.api.tick();
  for (const ws of h.peers) h.api.handle(ws, 901, Buffer.from([1, 1]));
  h.advance(300);
  h.api.tick();
  h.clients.delete(h.peers[0]);
  h.api.logout(h.peers[0]);
  assert.equal(h.api.state(h.roles[0]).lockedUntil, h.now() + 3600000, 'dropping out mid-match still locks');
  assert.equal(h.api.inArena(h.peers[0]), false);
});
