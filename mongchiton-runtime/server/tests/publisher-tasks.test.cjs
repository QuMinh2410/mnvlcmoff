// The publisher's full 507-quest table, integrated as the authoritative base catalog
// (server/data/tasks.json) over the original. 4010 (the intro) stays first; the authored local chain
// (5000+/6000+) is kept beneath it. Quests whose kill/collect objectives name monsters that have no
// verified spawn here stay structurally valid but inert until that spawn data arrives — no spawns are
// invented (data-fidelity rule). This test pins the integration and classifies resolvable vs inert.
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const create = require('../src/gameplay/tasks.cjs'), { Writer } = require('../src/network/codec.cjs');
const { serverContext, unresolved } = require('../scripts/volamcm-import-tasks.cjs');
const { DEFAULT_VERIFY } = require('../src/gameplay/quest-spawns.cjs');

const ROOT = path.join(__dirname, '..', '..');
const defs = require('../data/tasks.json');
const publisher = defs.filter(d => d.source === 'publisher');
const authored = defs.filter(d => d.source === 'local');

test('the publisher 507-quest table is the base catalog, intro first, authored chain kept', () => {
  assert.ok(publisher.length >= 500, `expected the full publisher table, got ${publisher.length}`);
  assert.equal(defs[0].id, 4010, 'the intro 4010 is first');
  assert.equal(defs[0].source, 'publisher');
  // The authored local story chain and dailies survive beneath the publisher table, still marked local.
  assert.ok(authored.some(d => d.id >= 5000 && d.id < 6000), 'authored story chain kept');
  assert.ok(authored.some(d => d.id >= 6000 && d.id < 7000), 'authored dailies kept');
  // Whole catalog validates and every premise resolves inside it.
  assert.doesNotThrow(() => create.validate(defs));
  const ids = new Set(defs.map(d => d.id));
  for (const d of defs) if (d.premise) assert.ok(ids.has(d.premise), `quest ${d.id} premise ${d.premise} resolves`);
  // No duplicate ids after the override.
  assert.equal(ids.size, defs.length, 'no duplicate quest ids');
});

test('publisher quests reference only real data; field-inert ones are still playable via quest-spawns', () => {
  const ctx = serverContext();
  let fieldResolvable = 0, fieldInert = 0;
  for (const d of publisher) {
    const why = unresolved(d, ctx);
    if (why.length === 0) fieldResolvable++;
    else {
      fieldInert++;
      // The only reason a publisher quest lacks a field spawn is an unspawned monster — never anything
      // worse (missing item, malformed row), which would be real data corruption.
      for (const r of why) assert.match(r, /not spawned/, `quest ${d.id} inert for an unexpected reason: ${r}`);
    }
  }
  assert.ok(fieldResolvable >= 180, `expected most entry quests field-resolvable, got ${fieldResolvable}`);
  assert.equal(fieldResolvable + fieldInert, publisher.length);
  // Crucially, NO publisher quest is actually dead: every kill target resolves through quest-spawns'
  // default lookup (captured data + the play.volamcm.com reference-model fallback), so a field-inert
  // quest still spawns its monster next to the player on accept and can be completed.
  for (const d of publisher)
    for (const o of d.objectives)
      if (o.kind === 1) assert.ok(DEFAULT_VERIFY(o.id), `quest ${d.id} kill target ${o.id} must be spawnable`);
});

test('a resolvable publisher talk quest runs accept -> talk -> hand in over the tasks module', () => {
  const ctx = serverContext();
  const d = publisher.find(v => !v.premise && v.objectives.length === 1 && v.objectives[0].kind === 2
    && unresolved(v, ctx).length === 0);
  assert.ok(d, 'there is a premise-free, fully resolvable talk quest');
  const talk = d.objectives[0];
  const sc = id => JSON.parse(fs.readFileSync(path.join(ROOT, 'resolved-data', 'scene', id + '.json')));
  const scenes = new Map([d.acceptNpc.sceneId, d.endNpc.sceneId, talk.sceneId].map(id => [id, { npcs: sc(id).npcs }]));
  const role = { level: Math.max(d.level, d.endLevel), party: 1, scene: d.acceptNpc.sceneId, x: d.acceptNpc.x, y: d.acceptNpc.y,
    copper: 0, exp: 0, inventory: { pages: 10, slots: [] }, tasks: { active: {}, completed: {} } };
  const ws = { ready: true, role };
  const t = create({ definitions: defs, send: () => {}, save: () => {}, scenes,
    reward: (r, e, c) => { r.exp += e; r.copper += c; }, onChange: () => {}, inventory: { grant: () => true, snapshot: () => {} } });
  const action = (npc, id) => new Writer().i32(npc).i32(id).bytes();
  t.handle(ws, 302, action(d.acceptNpc.id, d.id));
  assert.ok(role.tasks.active[d.id], 'accepted');
  role.scene = talk.sceneId; role.x = talk.x; role.y = talk.y;
  t.handle(ws, 303, action(talk.id, d.id));
  assert.equal(role.tasks.active[d.id].counts[0], 1, 'talk objective done');
  role.scene = d.endNpc.sceneId; role.x = d.endNpc.x; role.y = d.endNpc.y;
  t.handle(ws, 304, action(d.endNpc.id, d.id));
  assert.ok(role.tasks.completed[d.id], 'handed in');
  assert.equal(role.exp, d.exp, 'exp reward granted');
});
