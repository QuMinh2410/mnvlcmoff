// The committed publisher quest layer (resolved-data/publisher/tasks.json): the 188 of the publisher's
// 507 quests that resolve to real captured NPCs/monsters/items on this server, imported by
// scripts/volamcm-import-tasks.cjs and appended under the original catalog by tasks.loadCatalog().
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const create = require('../src/gameplay/tasks.cjs'), { Writer } = require('../src/network/codec.cjs');

const ROOT = path.join(__dirname, '..', '..');
const base = require('../data/tasks.json');
const layer = require('../../resolved-data/publisher/tasks.json');

test('the publisher layer is a non-trivial set of real, validated, provenance-marked quests', () => {
  assert.ok(layer.length >= 150, `expected the bulk of the 507 to resolve, got ${layer.length}`);
  for (const d of layer) assert.equal(d.source, 'publisher:tasks.json', `quest ${d.id} must carry publisher provenance`);
  // None collides with an original/authored id; the importer excludes those.
  const baseIds = new Set(base.map(d => d.id));
  for (const d of layer) assert.ok(!baseIds.has(d.id), `publisher quest ${d.id} must not shadow an original id`);
  // The whole catalog validates and every premise resolves inside it (no dangling chains).
  const defs = create.loadCatalog();
  assert.doesNotThrow(() => create.validate(defs));
  const ids = new Set(defs.map(d => d.id));
  for (const d of layer) if (d.premise) assert.ok(ids.has(d.premise), `quest ${d.id} premise ${d.premise} must resolve`);
});

test('every publisher quest references real captured data (NPCs, monsters, items)', () => {
  const sceneCache = new Map();
  const scene = id => { if (!sceneCache.has(id)) sceneCache.set(id, JSON.parse(fs.readFileSync(path.join(ROOT, 'resolved-data', 'scene', id + '.json')))); return sceneCache.get(id); };
  const npcIds = id => new Set((scene(id).npcs || []).map(n => n.id));
  const items = new Set(require('../src/gameplay/inventory.cjs').itemDefinitions.map(d => d.id));
  for (const d of layer) {
    for (const key of ['acceptNpc', 'endNpc']) {
      const n = d[key];
      assert.ok(npcIds(n.sceneId).has(n.id), `quest ${d.id} ${key} ${n.id} not an NPC in scene ${n.sceneId}`);
    }
    for (const o of d.objectives) {
      if (o.kind === 2) assert.ok(npcIds(o.sceneId).has(o.id), `quest ${d.id} talk NPC ${o.id} not in scene ${o.sceneId}`);
      else if (o.kind === 3 || o.kind === 9) assert.ok(items.has(o.id), `quest ${d.id} item ${o.id} not in catalog`);
    }
    for (const rw of d.rewards) assert.ok(items.has(rw.id), `quest ${d.id} reward ${rw.id} not in catalog`);
  }
});

test('a publisher talk quest can be accepted and handed in over the tasks module', () => {
  const defs = create.loadCatalog();
  // A quest with no premise (an entry point) whose only objective is a kind-2 talk: simplest to drive.
  const d = defs.find(v => v.source === 'publisher:tasks.json' && !v.premise
    && v.objectives.length === 1 && v.objectives[0].kind === 2);
  assert.ok(d, 'there is at least one premise-free talk quest in the publisher layer');
  const talk = d.objectives[0];
  const scenes = new Map([d.acceptNpc.sceneId, d.endNpc.sceneId, talk.sceneId].map(id =>
    [id, { npcs: JSON.parse(fs.readFileSync(path.join(ROOT, 'resolved-data', 'scene', id + '.json'))).npcs }]));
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
