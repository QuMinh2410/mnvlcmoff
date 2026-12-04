const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Writer } = require("../src/network/codec.cjs");
const createDeadPolicy = require("../src/gameplay/dead-policy.cjs");

function make(now = () => 0) {
  const sent = [];
  const policy = createDeadPolicy({
    send: (to, id, fn) => { const w = new Writer(); fn(w); sent.push({ to, id, b: w.bytes() }); },
    now,
  });
  return { sent, policy };
}

test("classifier blocks gameplay mutations and allows reads/panel/chat/revive", () => {
  const { policy } = make();
  // Mutations (combat / movement / mount / auto) are blocked.
  for (const id of [3, 6, 200, 351, 819, 1120, 2080, 10051, 10061])
    assert.equal(policy.blocks(id), true, "blocks " + id);
  // Allowed while dead: handshake, ready, chat, ping, revive/death, ranking reads, any panel.
  for (const id of [1, 2, 4, 10002, 801, 0x321, 500, 501, 502, 503, 507, 370, 1200, 740, 260, 108])
    assert.equal(policy.blocks(id), false, "allows " + id);
});

// A tiny dispatch that mirrors the app.cjs wiring: the dead check sits before gameplay.handle.
function dispatch(policy, dead, id, b, log) {
  if (dead && policy.blocks(id)) { policy.reject({}, id); log.push("reject"); return; }
  log.push("handle"); // would reach gameplay.handle / inline handlers
}

test("while dead: an attack/cast/move is rejected, chat/panel/revive pass through", () => {
  const { sent, policy } = make();
  const log = [];
  dispatch(policy, true, 6, Buffer.alloc(6), log);    // attack -> reject
  dispatch(policy, true, 200, Buffer.alloc(8), log);  // cast   -> reject
  dispatch(policy, true, 10061, Buffer.alloc(6), log);// walk   -> reject
  dispatch(policy, true, 4, Buffer.alloc(3), log);    // chat   -> handle
  dispatch(policy, true, 501, Buffer.alloc(10), log); // panel  -> handle
  dispatch(policy, true, 0x321, Buffer.from([0]), log); // revive -> handle
  assert.deepEqual(log, ["reject", "reject", "reject", "handle", "handle", "handle"]);
  // The reject sends a Vietnamese death notice (S112).
  assert.ok(sent.length >= 1);
  assert.equal(sent[0].id, 112);
  const n = sent[0].b.readUInt16BE(1);
  assert.match(sent[0].b.toString("utf8", 3, 3 + n), /tử vong/);
});

test("once alive, every packet (including an attack) passes", () => {
  const { policy } = make();
  const log = [];
  for (const id of [6, 200, 10061, 819, 351, 2080, 1120, 4, 501])
    dispatch(policy, false, id, Buffer.alloc(0), log);
  assert.ok(log.every((x) => x === "handle"), "nothing blocked for a live player");
});

test("the death notice is throttled so a burst of dead casts is not spam", () => {
  let t = 0;
  const { sent, policy } = make(() => t);
  const ws = {};
  policy.reject(ws, 6); // t=0 -> notice
  t = 500; policy.reject(ws, 200); // within 1500ms -> no notice
  t = 1600; policy.reject(ws, 6);  // past throttle -> notice
  assert.equal(sent.length, 2);
});
