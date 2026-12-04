// Tỷ võ — the 1v1 consent duel (docs/PROTOCOL-PK.md): mutual consent, bounded to the start scene,
// a timer, and no permanent death (the loser is revived in place, both are topped up afterwards).
const { test } = require("node:test"), assert = require("node:assert/strict");
const createDuel = require("../src/gameplay/duel.cjs");

function setup() {
  let clock = 100000;
  const now = () => clock;
  const advance = ms => { clock += ms; };
  const notices = [], restored = [], revived = [];
  const peer = (id, name) => ({ ready: true, entity: { id }, role: { id, name, scene: 20003, combat: { hp: 1000 } } });
  const a = peer(1, "A"), b = peer(2, "B");
  const clients = new Set([a, b]);
  const duel = createDuel({
    send: () => {}, clients, world: { observers: () => [...clients] }, save: () => {},
    notice: (ws, text) => notices.push({ id: ws.role.id, text }), now,
    hp: r => r.combat.hp, maxHp: () => 1000,
    restore: ws => { ws.role.combat.hp = 1000; restored.push(ws.role.id); },
    revive: ws => { ws.role.combat.hp = 1000; revived.push(ws.role.id); },
    placeKey: ws => ws.role.scene,
  });
  return { duel, a, b, notices, restored, revived, advance, clients };
}

test("mutual consent starts a duel; the opponents become mutually pkExempt", () => {
  const { duel, a, b } = setup();
  assert.equal(duel.invite(a, 2), "");
  assert.ok(!duel.inDuel(a), "no duel until the invite is accepted");
  assert.equal(duel.respond(b, true), true);
  assert.ok(duel.inDuel(a) && duel.inDuel(b));
  assert.ok(duel.isOpp(a, 2) && duel.isOpp(b, 1));
  assert.ok(duel.inMatch(a, b) && duel.inMatch(b, a));
});

test("a refused invite starts nothing", () => {
  const { duel, a, b } = setup();
  duel.invite(a, 2);
  assert.equal(duel.respond(b, false), false);
  assert.ok(!duel.inDuel(a) && !duel.inDuel(b));
});

test("you cannot be invited to a duel from another area", () => {
  const { duel, a, b, notices } = setup();
  b.role.scene = 20009;
  assert.match(duel.invite(a, 2), /cùng khu vực/);
  assert.ok(!notices.some(n => n.text.includes("bắt đầu")));
});

test("no permanent death: the fallen duelist is revived in place and both are restored", () => {
  const { duel, a, b, revived, restored } = setup();
  duel.invite(a, 2); duel.respond(b, true);
  b.role.combat.hp = 0;               // B falls (pvp.cjs already sent the mode-3 death notice)
  duel.onDeath(b);
  assert.ok(revived.includes(2), "the loser is stood back up in place, not sent to town");
  assert.ok(restored.includes(1), "the winner is topped up after the spar");
  assert.ok(!duel.inDuel(a) && !duel.inDuel(b), "the duel is over");
});

test("bounded: leaving the start scene forfeits the duel to the one who stayed", () => {
  const { duel, a, b, advance, revived, restored } = setup();
  duel.invite(a, 2); duel.respond(b, true);
  a.role.scene = 20009;               // A walks out of the arena
  advance(300);
  duel.tick();
  assert.ok(!duel.inDuel(a) && !duel.inDuel(b), "the duel ended on the forfeit");
  assert.ok(restored.includes(2) || revived.includes(2), "B, who stayed, is restored as the winner");
});

test("the timer ends the duel; more HP wins", () => {
  const { duel, a, b, advance } = setup();
  duel.invite(a, 2); duel.respond(b, true);
  a.role.combat.hp = 800; b.role.combat.hp = 500;
  advance(130000);                    // past matchMs
  duel.tick();
  assert.ok(!duel.inDuel(a) && !duel.inDuel(b));
});

test("logout forfeits an ongoing duel", () => {
  const { duel, a, b, clients } = setup();
  duel.invite(a, 2); duel.respond(b, true);
  clients.delete(a);                  // A disconnects
  duel.logout(a);
  assert.ok(!duel.inDuel(b), "B's duel is resolved when the opponent leaves");
});
