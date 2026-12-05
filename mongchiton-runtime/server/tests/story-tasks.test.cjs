// Tests for the authored main-story chain (ids 5000+) and daily quests (ids 6000+) added to
// server/data/tasks.json. These check that (1) every quest cross-references a REAL npc/monster/
// scene/item from the captured data, (2) a representative main-chain quest runs end to end over
// the tasks module (accept -> each objective kind progresses -> hand in -> reward -> next premise
// unlocks), (3) a daily quest reopens after local midnight, and (4) the first new quest can be
// accepted over the wire and arrives as S 321 TaskInfo.
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { spawn } = require('node:child_process'), { once } = require('node:events');
const os = require('node:os'); const { WebSocket } = require('ws');
const create = require('../src/gameplay/tasks.cjs'), { Writer } = require('../src/network/codec.cjs');

const ROOT = path.join(__dirname, '..', '..');
const defs = require('../data/tasks.json');
// The authored local quests are identified by provenance, not id range: the publisher's real 507-quest
// table (now the base catalog) also uses ids in the 5000+/6000+ range, so filtering by id would mix them
// in. source:'local' is exactly the authored story chain (type 1) and dailies.
const authored = defs.filter(d => d.source === 'local');
const mains = authored.filter(d => d.type === 1);
const dailies = authored.filter(d => d.repeat === 'daily');

// ---- real-data lookups used to cross-check every reference -----------------------------------
const sceneCache = new Map();
const scene = id => { if (!sceneCache.has(id)) sceneCache.set(id, JSON.parse(fs.readFileSync(path.join(ROOT, 'resolved-data', 'scene', id + '.json')))); return sceneCache.get(id); };
const npcIds = id => new Set((scene(id).npcs || []).map(n => n.id));
const monsterScenes = require(path.join(ROOT, 'resolved-data', 'original-monsters.json')).scenes;
const monsterCfgIds = id => new Set((monsterScenes[String(id)] || []).map(m => m.cfgId));
// The resolvable inventory catalog, rebuilt the way the generator and inventory.cjs build it.
function itemIds() {
  const g = path.join(__dirname, '..', 'src', 'gameplay'), d = path.join(__dirname, '..', 'data');
  const originalMall = require(path.join(ROOT, 'resolved-data', 'original-mall.json'));
  const gear = [{ id: 900101 }, { id: 900102 }, { id: 900103 }, { id: 2011 }, { id: 2012 }];
  const vipGear = require(path.join(d, 'vip-gear.json')).items;
  const localDefs = [...gear, ...vipGear, ...[[900021], [900022], [900023], [900024]].map(([id]) => ({ id })),
    { id: 900025 }, { id: 900020 }, ...require(path.join(d, 'meridian.json')).items, { id: 900013 }, { id: 900001 }, { id: 900002 }];
  const originalIds = new Set(originalMall.items.map(v => v.id));
  const mountItems = require(path.join(ROOT, 'resolved-data', 'mount-items.json'));
  const systemItems = [...require(path.join(d, 'original-items.json')).items, ...require(path.join(g, 'dugu.cjs')).items,
    ...require(path.join(d, 'dantian.json')).items, ...require(path.join(d, 'jingjie.json')).items];
  const base = [...localDefs.filter(v => !originalIds.has(v.id)), ...originalMall.items,
    ...mountItems.filter(v => !originalIds.has(v.id) && !localDefs.some(x => x.id === v.id))];
  const taken = new Set(base.map(v => v.id));
  const assets = require(path.join(__dirname, '..', 'src', 'data', 'items.cjs'));
  return new Set(assets.merge([...base, ...systemItems.filter(v => !taken.has(v.id) && (taken.add(v.id), true))]).map(d => d.id));
}

test('the authored chain is present, marked local, chained by premise and never touches 4010', () => {
  create.validate(defs);
  assert.ok(mains.length >= 20 && mains.length <= 30, `expected 20-30 main quests, got ${mains.length}`);
  assert.ok(dailies.length >= 3, `expected a handful of dailies, got ${dailies.length}`);
  // 4010 (Tỉnh Mộng, the intro) stays first; it now comes from the publisher's real quest table.
  assert.equal(defs[0].id, 4010);
  assert.equal(defs[0].name, 'Tỉnh Mộng', '4010 is the original intro quest');
  assert.equal(defs[0].source, 'publisher', '4010 comes from the publisher quest table');
  for (const d of [...mains, ...dailies]) assert.equal(d.source, 'local', `quest ${d.id} must be marked local`);
  // The main chain is one storyline: sorted by id, each premise is the previous quest, opening on 4010.
  const chain = [...mains].sort((a, b) => a.id - b.id);
  assert.equal(chain[0].premise, 4010, 'the first new quest must chain off the intro 4010');
  for (let i = 1; i < chain.length; i++) assert.equal(chain[i].premise, chain[i - 1].id, `quest ${chain[i].id} premise`);
  for (const d of chain) assert.equal(d.type, 1, `main quest ${d.id} is type 1`);
  // Levels rise monotonically along the storyline and span roughly 2..50.
  for (let i = 1; i < chain.length; i++) assert.ok(chain[i].level >= chain[i - 1].level, `levels rise at ${chain[i].id}`);
  assert.ok(chain[0].level <= 3 && chain.at(-1).endLevel >= 45 && chain.at(-1).endLevel <= 55, 'span ~2..50');
  // Dailies repeat daily, are not main-line, and carry no premise.
  for (const d of dailies) { assert.equal(d.repeat, 'daily'); assert.notEqual(d.type, 1); assert.equal(d.premise || 0, 0); }
});

test('every objective, giver and reward of the authored quests resolves to real captured data', () => {
  const items = itemIds();
  for (const d of [...mains, ...dailies]) {
    // accept/end NPCs are real NPCs standing in their stated scene.
    for (const key of ['acceptNpc', 'endNpc']) {
      const n = d[key];
      assert.ok(npcIds(n.sceneId).has(n.id), `quest ${d.id} ${key} ${n.id} is not an NPC in scene ${n.sceneId}`);
    }
    for (const o of d.objectives) {
      if (o.kind === 1) assert.ok(monsterCfgIds(o.sceneId).has(o.id), `quest ${d.id} kill target cfgId ${o.id} is not a monster in scene ${o.sceneId}`);
      else if (o.kind === 2) assert.ok(npcIds(o.sceneId).has(o.id), `quest ${d.id} talk target ${o.id} is not an NPC in scene ${o.sceneId}`);
      else if (o.kind === 3) {
        assert.ok(items.has(o.id), `quest ${d.id} collect item ${o.id} does not resolve`);
        assert.ok(o.drop && Array.isArray(o.drop.monsters) && o.drop.monsters.length, `quest ${d.id} collect objective needs a drop source`);
        for (const c of o.drop.monsters) assert.ok(monsterCfgIds(o.sceneId).has(c), `quest ${d.id} drop monster ${c} is not in scene ${o.sceneId}`);
      } else if (o.kind === 52 || o.kind === 53) {
        assert.ok(o.reach && o.reach.sceneId && Number.isInteger(o.reach.x) && Number.isInteger(o.reach.y), `quest ${d.id} reach objective needs coordinates`);
        assert.ok(o.reach.x >= 0 && o.reach.x < scene(o.reach.sceneId).w && o.reach.y >= 0 && o.reach.y < scene(o.reach.sceneId).h, `quest ${d.id} reach is off the map`);
      } else assert.fail(`quest ${d.id} uses unexpected objective kind ${o.kind}`);
    }
    for (const rw of d.rewards) assert.ok(items.has(rw.id), `quest ${d.id} reward item ${rw.id} does not resolve`);
  }
  // The authored chain must actually use every objective kind the task called for.
  const used = new Set([...mains, ...dailies].flatMap(d => d.objectives.map(o => o.kind)));
  for (const k of [1, 2, 3, 52, 53]) assert.ok(used.has(k), `objective kind ${k} is never used`);
});

// ---- a factory harness that stores a real bag, so collect + reward paths run for real ---------
function scenesMap(ids) { return new Map(ids.map(id => [id, { npcs: scene(id).npcs }])); }
function harness(sceneIds, role) {
  const packets = [];
  const grant = (r, id, n) => { r.inventory ||= { pages: 10, slots: [] }; r.inventory.slots.push({ id, slot: 100 + r.inventory.slots.length, count: n }); return true; };
  const ws = { ready: true, role };
  const t = create({ definitions: defs, send: (ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => {}, scenes: scenesMap(sceneIds), reward: (r, e, c) => { r.exp = (r.exp || 0) + e; r.copper = (r.copper || 0) + c; },
    onChange: () => {}, inventory: { grant, snapshot: () => {} }, random: () => 0 });
  return { t, ws, packets };
}
const action = (npc, id) => new Writer().i32(npc).i32(id).bytes();
const held = (r, id) => (r.inventory?.slots || []).filter(it => it.id === id && it.slot >= 100).reduce((n, it) => n + it.count, 0);
// Minimal S 320 menu reader. The stub send() stores the raw body (no 6-byte wire header), so the
// body starts at offset 0: i32 npcId, i32 bigIcon, i32 shopType, u8 funcCount, u8 taskCount, then
// taskCount x {i32 taskId, u8 state}.
function menuTasks(b) { let o = 12; const funcs = b.readUInt8(o); o += 1; assert.equal(funcs, 0); const n = b.readUInt8(o); o += 1; const out = []; for (let i = 0; i < n; i++) { out.push({ id: b.readInt32BE(o), state: b.readUInt8(o + 4) }); o += 5; } return out; }
const at = (role, ref) => { role.scene = ref.sceneId; role.x = ref.x; role.y = ref.y; };

test('a kill + collect main quest (5027) runs end to end and unlocks the next premise (5028)', () => {
  const d = mains.find(v => v.id === 5027), next = mains.find(v => v.id === 5028);
  const kill = d.objectives.find(o => o.kind === 1), coll = d.objectives.find(o => o.kind === 3);
  const role = { level: d.endLevel, party: 1, scene: d.acceptNpc.sceneId, x: d.acceptNpc.x, y: d.acceptNpc.y, copper: 0, inventory: { pages: 10, slots: [] },
    tasks: { active: {}, completed: { [d.premise]: 1 } } };
  const { t, ws, packets } = harness([d.acceptNpc.sceneId, d.endNpc.sceneId], role);
  t.handle(ws, 302, action(d.acceptNpc.id, d.id));
  assert.ok(role.tasks.active[d.id], 'quest accepted');
  // Kills progress the kill objective and roll the collect drop (random()==0 < chance).
  for (let i = 0; i < kill.need; i++) t.event(ws, 1, kill.id, kill.sceneId);
  assert.equal(role.tasks.active[d.id].counts[d.objectives.indexOf(kill)], kill.need, 'kill objective complete');
  assert.ok(held(role, coll.id) >= coll.need, 'collect objective gathered from drops');
  // Hand in at the end NPC.
  at(role, d.endNpc);
  const copperBefore = role.copper;
  t.handle(ws, 304, action(d.endNpc.id, d.id));
  assert.ok(role.tasks.completed[d.id], 'quest completed');
  assert.equal(role.exp, d.exp); assert.equal(role.copper, copperBefore + d.copper);
  for (const rw of d.rewards) assert.ok(held(role, rw.id) >= rw.count, `reward ${rw.id} granted`);
  assert.equal(held(role, coll.id), 0, 'collected items were taken at hand-in');
  // The follow-up (premise = this quest) is now offered as acceptable at its accept NPC.
  packets.length = 0; role.level = next.level; at(role, next.acceptNpc);
  t.handle(ws, 300, new Writer().i32(next.acceptNpc.id).bytes());
  const rows = menuTasks(packets.filter(p => p.id === 320).at(-1).b);
  assert.ok(rows.some(r => r.id === next.id && r.state === 0), '5028 is offered as acceptable');
});

test('a talk main quest (5001) runs accept -> talk -> hand in -> reward', () => {
  const d = mains.find(v => v.id === 5001), talk = d.objectives.find(o => o.kind === 2);
  const role = { level: d.endLevel, party: 1, scene: d.acceptNpc.sceneId, x: d.acceptNpc.x, y: d.acceptNpc.y, copper: 0,
    inventory: { pages: 10, slots: [] }, tasks: { active: {}, completed: { [d.premise]: 1 } } };
  const { t, ws } = harness([d.acceptNpc.sceneId, d.endNpc.sceneId], role);
  t.handle(ws, 302, action(d.acceptNpc.id, d.id));
  at(role, { sceneId: talk.sceneId, x: talk.x, y: talk.y });
  t.handle(ws, 303, action(talk.id, d.id));
  assert.equal(role.tasks.active[d.id].counts[d.objectives.indexOf(talk)], 1, 'talk objective done');
  at(role, d.endNpc); t.handle(ws, 304, action(d.endNpc.id, d.id));
  assert.ok(role.tasks.completed[d.id], 'talk quest completed');
  for (const rw of d.rewards) assert.ok(held(role, rw.id) >= rw.count, `reward ${rw.id} granted`);
});

test('a reach objective (kind 52, quest 5025) completes when the player stands on the spot', () => {
  const d = mains.find(v => v.id === 5025), kill = d.objectives.find(o => o.kind === 1), reach = d.objectives.find(o => o.kind === 52);
  assert.ok(reach, '5025 has a kind-52 reach objective');
  const role = { level: d.endLevel, party: 1, scene: d.acceptNpc.sceneId, x: d.acceptNpc.x, y: d.acceptNpc.y, copper: 0,
    inventory: { pages: 10, slots: [] }, tasks: { active: {}, completed: { [d.premise]: 1 } } };
  const { t, ws } = harness([d.acceptNpc.sceneId, d.endNpc.sceneId], role);
  t.handle(ws, 302, action(d.acceptNpc.id, d.id));
  for (let i = 0; i < kill.need; i++) t.event(ws, 1, kill.id, kill.sceneId);
  // Not yet at the reach spot: still not ready.
  at(role, d.endNpc); t.handle(ws, 304, action(d.endNpc.id, d.id));
  assert.ok(role.tasks.active[d.id], 'cannot hand in before reaching the spot');
  // Stand on the reach spot, let the per-tick refresh pick it up, then hand in.
  role.scene = reach.reach.sceneId; role.x = reach.reach.x; role.y = reach.reach.y; t.refresh(ws);
  at(role, d.endNpc); t.handle(ws, 304, action(d.endNpc.id, d.id));
  assert.ok(role.tasks.completed[d.id], 'reach objective satisfied and quest handed in');
});

test('a daily quest (6001) can be done again after local midnight', () => {
  const d = dailies[0];
  let clock = new Date(2026, 0, 1, 12).getTime();
  const role = { level: d.endLevel, party: 1, scene: d.acceptNpc.sceneId, x: d.acceptNpc.x, y: d.acceptNpc.y, copper: 0, inventory: { pages: 10, slots: [] } };
  const packets = [];
  const grant = (r, id, n) => { r.inventory.slots.push({ id, slot: 100 + r.inventory.slots.length, count: n }); return true; };
  const t = create({ now: () => clock, definitions: defs, send: (ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); },
    save: () => {}, scenes: scenesMap([d.acceptNpc.sceneId, d.endNpc.sceneId]), reward: (r, e, c) => { r.copper += c; }, onChange: () => {}, inventory: { grant, snapshot: () => {} }, random: () => 0 });
  const ws = { ready: true, role };
  const run = () => { t.handle(ws, 302, action(d.acceptNpc.id, d.id)); for (const o of d.objectives) { if (o.kind === 1) for (let i = 0; i < o.need; i++) t.event(ws, 1, o.id, o.sceneId); else if (o.kind === 2) { const old = [role.scene, role.x, role.y]; role.scene = o.sceneId; role.x = o.x; role.y = o.y; t.handle(ws, 303, action(o.id, d.id)); [role.scene, role.x, role.y] = old; } else if (o.kind === 3) for (let i = 0; i < o.need; i++) grant(role, o.id, 1); } t.handle(ws, 304, action(d.endNpc.id, d.id)); };
  run(); assert.ok(role.tasks.completed[d.id], 'daily done once');
  t.handle(ws, 302, action(d.acceptNpc.id, d.id));
  assert.equal(role.tasks.active[d.id], undefined, 'cannot repeat the daily on the same day');
  clock += 24 * 3600e3; run();
  assert.ok(role.tasks.completed[d.id], 'daily reopened and completed again after midnight');
});

// ---- over-the-wire: accept the first new quest and see its S 321 TaskInfo --------------------
const frame = (id, body) => { const b = Buffer.alloc(6 + body.length); b.writeUInt16BE(b.length); b.writeInt32BE(id, 2); body.copy(b, 6); return b; };
const delay = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, tries = 200) { for (let i = 0; i < tries; i++) { const v = fn(); if (v) return v; await delay(10); } throw new Error('timed out waiting for packet'); }

test('the first new quest (5001) is accepted over the wire and arrives as S 321 TaskInfo',
  { timeout: 20000 }, async () => {
    const port = 42217, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mct-story-'));
    const state = path.join(dir, 'state.json');
    const env = { ...process.env, OPEN_LOGIN: '1', OFFLINE: '1', ADMIN_LOCAL: '1', MYSQL_URL: '', REDIS_URL: '', PORT: String(port), STATE_FILE: state, SAVE_INTERVAL_MS: '60000' };
    let child = spawn(process.execPath, ['server/index.cjs'], { cwd: path.join(__dirname, '..', '..'), env, stdio: ['ignore', 'pipe', 'pipe'] });
    await once(child.stdout, 'data');
    let ws;
    const api = async (route, body) => (await fetch(`http://127.0.0.1:${port}/api/${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    const admin = async (id, action, body) => (await fetch(`http://127.0.0.1:${port}/admin-api/roles/${id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'X-VLCM-Admin': '1' }, body: JSON.stringify(body) })).json();
    try {
      const { token } = await api('login', { account: 'story' });
      const { role } = await api('role/create', { token, name: 'Mộng Khách', party: 1, head: 10 });
      ws = new WebSocket(`ws://127.0.0.1:${port}/ws`); await once(ws, 'open');
      const messages = []; ws.on('message', b => messages.push(b));
      const hello = Buffer.alloc(8 + Buffer.byteLength(token)); hello.writeUInt16BE(3); hello.writeUInt16BE(Buffer.byteLength(token), 2); hello.write(token, 4); hello.writeInt32BE(role.id, 4 + Buffer.byteLength(token));
      ws.send(frame(1, hello));
      await until(() => messages.some(b => b.readInt32BE(2) === 102));
      const ready = Buffer.alloc(4); ready.writeInt32BE(20001); ws.send(frame(2, ready));
      await until(() => messages.some(b => b.readInt32BE(2) === 103));
      // Promote to level 2 and mark the intro 4010 done, so 5001 becomes acceptable at NPC 1000.
      const lvl = await admin(role.id, 'basic', { level: 2 }); assert.equal(lvl.ok, true, lvl.error);
      const pre = await admin(role.id, 'task', { taskId: 4010, state: 'completed' }); assert.equal(pre.ok, true, pre.error);
      // Open the NPC menu: the server sends S 321 for every acceptable quest, 5001 among them.
      messages.length = 0;
      ws.send(frame(300, new Writer().i32(1000).bytes()));
      const info = await until(() => messages.find(b => b.readInt32BE(2) === 321 && b.readInt32BE(6) === 5001));
      assert.ok(info, 'received S 321 TaskInfo for 5001');
      // Accept it and confirm the server answers S 324 act=1 ok=1 for 5001.
      messages.length = 0;
      ws.send(frame(302, new Writer().i32(1000).i32(5001).bytes()));
      const res = await until(() => messages.find(b => b.readInt32BE(2) === 324 && b.readInt32BE(7) === 5001));
      assert.equal(res.readUInt8(6), 1, 'act = accept');
      assert.equal(res.readUInt8(11), 1, 'accept succeeded');
      // And an S 322 TaskUpdate puts 5001 into state 1 (doing).
      const upd = await until(() => messages.find(b => b.readInt32BE(2) === 322 && b.readInt32BE(6) === 5001));
      assert.equal(upd.readUInt8(10), 1, '5001 is now in progress');
    } finally {
      if (ws) ws.terminate();
      if (child && child.exitCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
