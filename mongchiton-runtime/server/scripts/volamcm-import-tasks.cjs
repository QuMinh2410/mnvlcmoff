// Converts volamcm quests into the server quest catalog (schema in server/src/gameplay/tasks.cjs) and
// writes the optional layer resolved-data/volamcm-licensed/tasks.json, with tasks-report.json beside it.
// Both are git-ignored (docs/VOLAMCM-SOURCE.md).
//
// Usage: node server/scripts/volamcm-import-tasks.cjs [--input=<file>]
//   default input: raw/<sha>/tables/task-table.json of the latest extraction.
//
// Input rows must already be in the catalog shape (acceptNpc/endNpc objects, objectives[], dialogs[]):
// that is the S 321 TaskInfo layout both games' clients parse. play.volamcm.com ships its own
// task-table.json only inside the sealed table pack (see volamcm-extract.cjs), so its column layout has
// not been seen; rows in any other shape are refused with their keys listed rather than mapped by guess.
//
// A quest is imported only if everything it names exists in this server: both NPCs in their scenes,
// every objective's NPC, monster (spawned in that scene by monsters.cjs), item or horse, every reward
// item, every scene and NPC its {link#...} text points at, and its premise (imported or original).
// Skipping a quest skips the quests that follow it in the chain. Original ids (server/data/tasks.json)
// are never replaced.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const layer = require('../src/gameplay/volamcm-layer.cjs');
const { validate } = require('../src/gameplay/tasks.cjs');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));

// What this server actually has, keyed the way quests refer to it.
function serverContext() {
  const sceneDir = path.join(ROOT, 'resolved-data/scene');
  const scenes = new Map(fs.readdirSync(sceneDir).filter(f => f.endsWith('.json')).map(f => read(path.join(sceneDir, f))).map(s => [s.id, s]));
  const { CollisionMaps } = require('../src/map/collision.cjs');
  const collision = new CollisionMaps(scenes, path.join(ROOT, 'resolved-data/map'));
  const monsters = new Map();
  for (const id of scenes.keys()) monsters.set(id, new Set(require('../src/gameplay/monsters.cjs').spawns(id, collision.maps.get(id)).map(m => m.cfgId)));
  return {
    scenes: new Map([...scenes].map(([id, s]) => [id, new Set((s.npcs || []).map(n => n.id))])),
    monsters,
    items: new Set(require('../src/gameplay/inventory.cjs').itemDefinitions.map(d => d.id)),
    horses: new Set(Object.keys(read(path.join(ROOT, 'server/data/mount-models.json'))).map(Number)),
    original: read(path.join(ROOT, 'server/data/tasks.json')),
  };
}

const CATALOG_KEYS = ['id', 'type', 'name', 'acceptNpc', 'endNpc', 'objectives', 'rewards'];
// Reasons a quest cannot run here; empty when it can.
function unresolved(d, ctx) {
  const why = [];
  const missing = CATALOG_KEYS.filter(k => d[k] === undefined);
  if (missing.length) return [`unknown row format (missing ${missing.join(', ')}; keys: ${Object.keys(d).slice(0, 12).join(', ')})`];
  const npcIn = (id, scene, what) => {
    if (scene) { if (!ctx.scenes.has(scene)) why.push(`${what}: scene ${scene} not in server`); else if (!ctx.scenes.get(scene).has(id)) why.push(`${what}: npc ${id} not in scene ${scene}`); }
    else if (![...ctx.scenes.values()].some(s => s.has(id))) why.push(`${what}: npc ${id} not in server`);
  };
  npcIn(d.acceptNpc?.id, d.acceptNpc?.sceneId, 'acceptNpc');
  npcIn(d.endNpc?.id, d.endNpc?.sceneId, 'endNpc');
  for (const [i, v] of (d.objectives || []).entries()) {
    const at = `objective ${i + 1}`;
    if (v.sceneId && !ctx.scenes.has(v.sceneId)) { why.push(`${at}: scene ${v.sceneId} not in server`); continue; }
    if (v.kind === 1) {
      const where = v.sceneId ? [ctx.monsters.get(v.sceneId)] : [...ctx.monsters.values()];
      if (!where.some(s => s?.has(v.id))) why.push(`${at}: monster ${v.id} not spawned${v.sceneId ? ' in scene ' + v.sceneId : ''}`);
    } else if (v.kind === 2) npcIn(v.id, v.sceneId, at);
    else if (v.kind === 3 || v.kind === 9) {
      if (!ctx.items.has(v.id)) why.push(`${at}: item ${v.id} not in catalog`);
      if (v.kind === 3 && v.drop) for (const m of v.drop.monsters || []) if (![...ctx.monsters.values()].some(s => s.has(m))) why.push(`${at}: drop monster ${m} not spawned`);
    } else if (v.kind === 8) { if (!ctx.horses.has(v.id)) why.push(`${at}: horse ${v.id} not in server`); }
    else if (v.kind === 51) why.push(`${at}: recharge objective has no system here`);
    else if ((v.kind === 52 || v.kind === 53) && !v.reach) why.push(`${at}: condition ${v.kind} has no way to progress`);
    else if (v.reach && !ctx.scenes.has(v.reach.sceneId)) why.push(`${at}: reach scene ${v.reach.sceneId} not in server`);
  }
  for (const r of d.rewards || []) if (!ctx.items.has(r.id)) why.push(`reward item ${r.id} not in catalog`);
  for (const key of ['publishDes', 'unEndDes', 'endDes', 'targetDes']) {
    for (const m of String(d[key] || '').matchAll(/\{link#([^}]*)\}/g)) {
      const f = Object.fromEntries(m[1].split(',').map(p => p.split(':')).filter(p => p.length === 2).map(([k, v]) => [k, Number(v)]));
      if (f.scene && !ctx.scenes.has(f.scene)) why.push(`${key}: link scene ${f.scene} not in server`);
      // npc:-1 (and 0) is a coordinate-only {link} to a map spot (scene/x/y/dis), not an NPC reference;
      // only a positive npc id names a real NPC to resolve.
      else if (f.npc > 0) npcIn(f.npc, f.scene, `${key} link`);
    }
  }
  if (!why.length) { try { validate([{ ...d, premise: 0 }]); } catch (e) { why.push(e.message); } }
  return [...new Set(why)];
}

// rows: quests in catalog shape. Returns {tasks, skipped:[{id, name, reasons}]}.
function convert(rows, ctx, source) {
  const originalIds = new Set(ctx.original.map(d => d.id));
  const ok = new Map(), skipped = [], seen = new Set();
  for (const d of rows) {
    const reasons = seen.has(d.id) ? ['duplicate id in input'] : originalIds.has(d.id) ? ['id belongs to an original quest'] : unresolved(d, ctx);
    seen.add(d.id);
    if (reasons.length) skipped.push({ id: d.id, name: d.name, reasons });
    else ok.set(d.id, { ...d, source });
  }
  // Chains: a quest stays only if its premise is original or imported.
  for (let changed = true; changed;) {
    changed = false;
    for (const d of ok.values()) {
      if (!d.premise || originalIds.has(d.premise) || ok.has(d.premise)) continue;
      ok.delete(d.id); changed = true;
      skipped.push({ id: d.id, name: d.name, reasons: [skipped.some(s => s.id === d.premise) ? `premise ${d.premise} skipped` : `premise ${d.premise} not in input`] });
    }
  }
  return { tasks: [...ok.values()], skipped };
}

function summarize(skipped) {
  const counts = {};
  for (const s of skipped) for (const r of s.reasons) { const k = r.replace(/\d+/g, '#'); counts[k] = (counts[k] || 0) + 1; }
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, count }));
}

function main() {
  const args = process.argv.slice(2);
  const opt = n => args.find(x => x.startsWith('--' + n + '='))?.slice(n.length + 3);
  const out = layer.dir();
  const latest = fs.existsSync(path.join(out, 'latest.json')) ? read(path.join(out, 'latest.json')) : null;
  const input = opt('input') || (latest && path.join(out, latest.raw, 'tables/task-table.json'));
  const report = { generatedAt: new Date().toISOString(), sha: latest?.sha || null, input: input ? path.relative(ROOT, input).replace(/\\/g, '/') : null };
  if (!input || !fs.existsSync(input)) {
    const table = latest && read(path.join(out, latest.raw, 'inventory.json')).tables.find(t => t.name === 'task-table.json');
    report.status = table?.status === 'sealed' ? 'sealed: task-table.json is only in the sealed table pack; nothing imported' : 'no input';
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'tasks-report.json'), JSON.stringify(report, null, 1));
    console.log(report.status);
    return;
  }
  const raw = read(input), rows = Array.isArray(raw) ? raw : raw.tasks;
  if (!Array.isArray(rows)) throw Error('input is neither an array nor {tasks: [...]}');
  const { tasks, skipped } = convert(rows, serverContext(), `volamcm:${latest?.sha || 'unknown'}`);
  fs.writeFileSync(path.join(out, 'tasks.json'), JSON.stringify(tasks, null, 1));
  Object.assign(report, { status: 'imported', rows: rows.length, imported: tasks.length, skipped: skipped.length, reasons: summarize(skipped), skippedQuests: skipped });
  fs.writeFileSync(path.join(out, 'tasks-report.json'), JSON.stringify(report, null, 1));
  console.log(`${tasks.length} imported, ${skipped.length} skipped`);
  for (const r of report.reasons.slice(0, 10)) console.log(`  ${r.count}× ${r.reason}`);
}

module.exports = { convert, unresolved, serverContext, summarize };
if (require.main === module) main();
