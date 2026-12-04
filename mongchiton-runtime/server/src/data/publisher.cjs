// Optional authoritative item layer supplied by the game's PUBLISHER.
//
// When resolved-data/publisher/ exists it is loaded at startup and takes PRIORITY over the project's
// own local/authored data (docs/PUBLISHER-DATA.md). When the directory is absent (a fresh clone) this
// module reports `present: false` and every export is empty, so the server runs unchanged. A file that
// is missing or malformed is skipped with one warning; the rest of the layer still loads.
//
// Files (see docs/PUBLISHER-DATA.md for the full shape):
//   goods.json          [ {id,name,desc,kind,icon,iconBig,stack,limitGrade,party,position,model,
//                           durability,attack,defence,crit,dodge,hp,mp,sp,attackSpeed,moveSpeed,
//                           buyPrice,salePrice,coolingTime,publicType,publicTime,drugType,drugValue,
//                           shopType} ]                      — 4492 S240 item definitions.
//   task-items.json     { items:[ <goods-shape> PLUS optMax[7], presetStars[], presetOpts[{type,val}],
//                           presetInnate ] }                 — 21 highest-fidelity defs.
//   shop-items.json     { "<sceneId>": [itemId, ...] }       — what each scene's shop sells.
//   quest-drops.json    [ {sceneId,cfgId,item,name} ]        — a monster (cfgId) on a scene drops an item.
//   client-item-ids.json [ itemId, ... ]                     — ids the client recognises (a whitelist of
//                           a subset — not the full catalog; do NOT drop catalog items absent from it).
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.resolve(__dirname, '../../../resolved-data/publisher');

function empty() {
  return { present: false, catalog: new Map(), taskItemIds: new Set(), shops: new Map(), questDrops: [], clientItemIds: new Set() };
}

// Loads the layer from `dir` (defaults to resolved-data/publisher). Re-entrant: tests may move the
// directory and call load() again, or pass a different dir, to exercise the absent/malformed paths.
function load(dir = DIR) {
  let warned = false;
  const warnOnce = msg => { if (!warned) { warned = true; console.warn('[publisher] ' + msg); } };
  const readJson = name => {
    try { return { ok: true, data: JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) }; }
    catch (e) { warnOnce(`could not read ${name} (${e.message}); that file is skipped`); return { ok: false, data: null }; }
  };

  if (!fs.existsSync(dir)) return empty();
  // goods.json is the backbone of the layer; without a usable catalog there is no layer.
  const goods = readJson('goods.json');
  if (!goods.ok || !Array.isArray(goods.data)) { warnOnce('goods.json absent or invalid; publisher layer disabled'); return empty(); }

  const taskRes = readJson('task-items.json');
  const taskItems = taskRes.ok && Array.isArray(taskRes.data?.items) ? taskRes.data.items : [];

  const shopRes = readJson('shop-items.json');
  const shopRaw = shopRes.ok && shopRes.data && typeof shopRes.data === 'object' ? shopRes.data : {};
  const shops = new Map();
  for (const [scene, ids] of Object.entries(shopRaw))
    if (Array.isArray(ids)) shops.set(Number(scene), ids.filter(id => Number.isInteger(id)));

  const questRes = readJson('quest-drops.json');
  const questDrops = (questRes.ok && Array.isArray(questRes.data) ? questRes.data : [])
    .filter(q => q && Number.isInteger(q.sceneId) && Number.isInteger(q.cfgId) && Number.isInteger(q.item));

  const clientRes = readJson('client-item-ids.json');
  const clientItemIds = new Set((clientRes.ok && Array.isArray(clientRes.data) ? clientRes.data : []).filter(Number.isInteger));

  // Combine goods with the richer task-items, task-items winning per field. Currency pseudo-items
  // (id <= 0: Đồng/Vàng/Vàng khóa) are not real catalog items and are left out.
  const catalog = new Map();
  for (const d of goods.data) if (Number.isInteger(d.id) && d.id > 0) catalog.set(d.id, { ...d });
  for (const d of taskItems) if (Number.isInteger(d.id) && d.id > 0) catalog.set(d.id, { ...(catalog.get(d.id) || {}), ...d });

  return { present: true, catalog, taskItemIds: new Set(taskItems.map(d => d.id)), shops, questDrops, clientItemIds };
}

module.exports = load();
module.exports.load = load; // exposed for tests (e.g. to assert behaviour when the directory is absent)
module.exports.DIR = DIR;
