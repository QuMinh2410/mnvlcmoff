// Measures how play.volamcm.com ids line up with Mộng Chí Tôn's and writes
// resolved-data/volamcm-licensed/mapping-report.json (git-ignored; see docs/VOLAMCM-SOURCE.md).
//
// Usage: node server/scripts/volamcm-map-ids.cjs   (after volamcm-extract.cjs)
//
// Inputs: the latest extraction (raw/<sha>/), the committed reference pack resolved-data/volamcm/
// (build e40fe908) and Mộng Chí Tôn's own data: resolved-data/scene/*.json, original-monsters.json,
// original-monster-spots.json, the server item catalog and the mirrored client (build 7c1bebf98598).
// Per category: how many ids each side has, how many both have, and the conflicts (same id, different
// name/model/path). A category whose volamcm table is in the sealed pack is reported as such.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../..');
const OUT = path.join(ROOT, 'resolved-data/volamcm-licensed');
const H5 = path.join(ROOT, 'client/cdn-mct.tepaylink.vn/h5');
const read = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sample = (list, n = 25) => list.slice(0, n);

// The mirrored client's encrypted resource names (same rule as fetch-assets.cjs).
const RES = read(path.join(ROOT, 'server/config/resources.json'));
const KEY = Buffer.from(RES.k, 'hex');
function reseFile(logical) {
  const h = crypto.createHash('sha256').update(Buffer.concat([KEY, Buffer.from('n'), Buffer.from(logical.toLowerCase())])).digest().subarray(0, 16).toString('hex');
  return path.join(H5, 'rese', String(RES.g), h.slice(0, 2), h.slice(2) + '.vres');
}

function mctData() {
  const scenes = fs.readdirSync(path.join(ROOT, 'resolved-data/scene')).filter(f => f.endsWith('.json')).map(f => read(path.join(ROOT, 'resolved-data/scene', f)));
  const observed = Object.values(read(path.join(ROOT, 'resolved-data/original-monsters.json')).scenes).flat();
  const spots = read(path.join(ROOT, 'resolved-data/original-monster-spots.json')).spots;
  const monsters = new Map();
  for (const r of observed) if (!monsters.has(r.cfgId)) monsters.set(r.cfgId, { name: r.name, model: r.model, hp: r.maxHp });
  for (const s of spots) if (!monsters.has(s.monsterID)) monsters.set(s.monsterID, { name: s.monsterName });
  const items = require('../src/gameplay/inventory.cjs').itemDefinitions;
  return { scenes, monsters, items };
}

function scenesReport(raw, mct) {
  const ref = read(path.join(ROOT, 'resolved-data/volamcm/scenes.json'));
  const mapDir = path.join(raw, 'assets/map');
  const vlPaths = new Set(fs.existsSync(mapDir) ? fs.readdirSync(mapDir) : []);
  const mctPaths = new Set(mct.scenes.map(s => s.pathName));
  const byId = new Map(mct.scenes.map(s => [s.id, s]));
  const refIds = Object.keys(ref).map(Number);
  const both = refIds.filter(id => byId.has(id));
  const pathConflicts = both.filter(id => byId.get(id).pathName !== ref[id].pathName).map(id => ({ id, mct: byId.get(id).pathName, volamcm: ref[id].pathName }));
  const nameConflicts = both.filter(id => byId.get(id).name !== ref[id].name).map(id => ({ id, mct: byId.get(id).name, volamcm: ref[id].name }));
  return {
    note: 'Scene ids: the e40fe908 reference pack (scene-table export). Path names: map/*/meta.json of the current build.',
    ids: { mct: mct.scenes.length, volamcmReference: refIds.length, both: both.length, samePathName: both.length - pathConflicts.length, pathConflicts, nameConflicts, volamcmOnly: refIds.filter(id => !byId.has(id)) },
    pathNames: { mct: mctPaths.size, volamcm: vlPaths.size, both: [...vlPaths].filter(p => mctPaths.has(p)).length,
      volamcmOnly: [...vlPaths].filter(p => !mctPaths.has(p)).sort(), mctOnly: [...mctPaths].filter(p => !vlPaths.has(p)).sort() },
  };
}

function monstersReport(mct) {
  const models = read(path.join(ROOT, 'resolved-data/volamcm/monster-models.json'));
  const ids = Object.keys(models).map(Number), both = ids.filter(id => mct.monsters.has(id));
  const conflicts = { name: [], model: [], hp: [] };
  for (const id of both) {
    const a = mct.monsters.get(id), b = models[id];
    if (a.name !== b.name) conflicts.name.push({ id, mct: a.name, volamcm: b.name });
    if (a.model !== undefined && a.model !== b.avatarId) conflicts.model.push({ id, mct: a.model, volamcm: b.avatarId });
    if (a.hp !== undefined && a.hp !== b.hp) conflicts.hp.push({ id, mct: a.hp, volamcm: b.hp });
  }
  const renderable = ids.filter(id => models[id].avatarId > 0 && fs.existsSync(reseFile(`data/avatar/clothes/mid${models[id].avatarId}.tse`)));
  return {
    note: 'cfgIds: the e40fe908 reference pack (monster-model export) against observed Mộng Chí Tôn monsters and the original spot catalog. The current build ships monster-model.json only in the sealed pack.',
    mct: mct.monsters.size, volamcmReference: ids.length, both: both.length, sameName: both.length - conflicts.name.length,
    conflicts: { name: conflicts.name, model: conflicts.model, hp: { count: conflicts.hp.length, sample: sample(conflicts.hp) } },
    volamcmModelRenderableByMirror: renderable.length,
  };
}

function avatarsReport(raw, mct) {
  const dir = path.join(raw, 'assets/avatar');
  const ids = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const kinds = {};
  for (const id of ids) {
    const kind = id.replace(/\d+$/, ''), file = reseFile(kind === 'eid' ? `data/avatar/effect/${id}.tse` : `data/avatar/clothes/${id}.tse`);
    const k = kinds[kind] ||= { volamcm: 0, inMirror: 0, highIds: 0 };
    k.volamcm++; if (fs.existsSync(file)) k.inMirror++;
    if (+id.slice(kind.length) >= 777000000) k.highIds++;
  }
  const used = new Set([...mct.scenes.flatMap(s => s.npcs || []).map(n => 'mid' + n.model), ...[...mct.monsters.values()].filter(m => m.model).map(m => 'mid' + m.model)]);
  return {
    note: 'Avatar ids named by the current build (avatar/<id>/manifest.json) checked against the mirrored client. mid777xxxxxx ids are volamcm\'s own numbering and never exist in the mirror.',
    volamcm: ids.length, byKind: kinds,
    mctModelsUsed: used.size, mctModelsNamedByVolamcm: [...used].filter(id => ids.includes(id)).length,
  };
}

function iconsReport(raw, mct, sub, mirrorDir, file) {
  const vlDir = path.join(raw, 'assets', sub);
  const vl = new Map((fs.existsSync(vlDir) ? fs.readdirSync(vlDir) : []).map(f => [Number(/(\d+)/.exec(f)?.[1]), path.join(vlDir, f)]));
  const mirror = path.join(H5, mirrorDir);
  const mine = new Map(fs.readdirSync(mirror).map(f => [Number(/(\d+)/.exec(f)?.[1]), path.join(mirror, f)]));
  const both = [...vl.keys()].filter(id => mine.has(id));
  const identical = both.filter(id => sha(vl.get(id)) === sha(mine.get(id)));
  const catalogIcons = [...new Set(mct.items.map(d => d.icon).filter(Number.isInteger))];
  return {
    volamcm: vl.size, mirror: mine.size, both: both.length, identicalBytes: identical.length,
    differentBytes: sample(both.filter(id => !identical.includes(id))),
    mctCatalogIcons: catalogIcons.length, mctCatalogIconsInMirror: catalogIcons.filter(i => mine.has(i)).length,
    mctCatalogIconsInVolamcm: catalogIcons.filter(i => vl.has(i)).length,
    mctCatalogIconsOnlyInVolamcm: sample(catalogIcons.filter(i => vl.has(i) && !mine.has(i)), 50),
    file,
  };
}

function main() {
  const latest = read(path.join(OUT, 'latest.json'));
  const raw = path.join(OUT, latest.raw);
  const inventory = read(path.join(raw, 'inventory.json'));
  const sealed = name => ({ status: inventory.tables.find(t => t.name === name)?.status || 'absent', table: name });
  const mct = mctData();
  const report = {
    generatedAt: new Date().toISOString(), volamcm: { sha: inventory.sha, manifest: inventory.manifest, referencePack: 'e40fe908' },
    mct: { build: '7c1bebf98598' },
    scenes: scenesReport(raw, mct),
    monsters: monstersReport(mct),
    avatars: avatarsReport(raw, mct),
    goodsIcons: iconsReport(raw, mct, 'goods-ico', 'res/data/ico_jpg', 'goods-ico/icon_<id>.jpg vs res/data/ico_jpg/icon_<id>.jpg'),
    skillIcons: iconsReport(raw, mct, 'skill-ico/ico_jpg', 'res/data/ico_jpg', 'skill-ico/ico_jpg/icon_<id>.jpg vs res/data/ico_jpg/icon_<id>.jpg'),
    npcs: { mct: mct.scenes.reduce((n, s) => n + (s.npcs || []).length, 0), volamcm: sealed('npc-table.json') },
    items: { mct: mct.items.length, volamcm: sealed('goods-table.json') },
    skills: { volamcm: sealed('skill-table.json') },
    quests: { mct: 1, volamcm: [sealed('task-table.json'), sealed('task-dialog-table.json')] },
    spawns: { volamcm: sealed('monster-point-table.json'), reference: 'resolved-data/volamcm/monster-points.json (already used by reference-packs.cjs)' },
    shops: { volamcm: sealed('shengwang-shop-table.json') },
    instances: { volamcm: sealed('instance-table.json') },
    drops: { volamcm: 'no drop table is named by the client; drops are decided by the volamcm server' },
  };
  fs.writeFileSync(path.join(OUT, 'mapping-report.json'), JSON.stringify(report, null, 1));
  const s = report.scenes, m = report.monsters, a = report.avatars, g = report.goodsIcons, k = report.skillIcons;
  console.log(`scenes: ids ${s.ids.both}/${s.ids.volamcmReference} shared (${s.ids.pathConflicts.length} path, ${s.ids.nameConflicts.length} name conflicts); path names ${s.pathNames.both}/${s.pathNames.volamcm}`);
  console.log(`monsters: ${m.both}/${m.volamcmReference} cfgIds shared, ${m.conflicts.name.length} name, ${m.conflicts.model.length} model, ${m.conflicts.hp.count} hp conflicts`);
  console.log(`avatars: ${a.volamcm} named, ${Object.values(a.byKind).reduce((n, v) => n + v.inMirror, 0)} also in the mirror`);
  console.log(`goods icons: ${g.both}/${g.volamcm} ids shared, ${g.identicalBytes} byte-identical; catalog icons in mirror ${g.mctCatalogIconsInMirror}/${g.mctCatalogIcons}, in volamcm ${g.mctCatalogIconsInVolamcm}`);
  console.log(`skill icons: ${k.both}/${k.volamcm} ids shared, ${k.identicalBytes} byte-identical`);
}

if (require.main === module) main();
