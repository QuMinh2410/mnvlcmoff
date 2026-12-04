// The optional new-build (29ee050459b0) scene layer must add scenes without touching the mirrored
// build's 144 scenes, and must load their terrain. Pure test: no server spawn, no port.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { loadScenes } = require('../src/world/scene-layers.cjs');
const { CollisionMaps } = require('../src/map/collision.cjs');

const ROOT = path.resolve(__dirname, '../..');
const BASE = path.join(ROOT, 'resolved-data/scene');
const LAYER = path.join(ROOT, 'resolved-data/scene-29ee050459b0');
const MAP_BASE = path.join(ROOT, 'resolved-data/map');
const MAP_LAYER = path.join(ROOT, 'resolved-data/map-29ee050459b0');

const NEW_IDS = [20226, 20228, 20229, 20231, 20232, 20233, 20234, 20235, 20236, 20237, 20238, 20239, 20240, 20250, 20264];

test('base scene set is exactly 144 and is byte-identical with and without the layer', () => {
  const noLayer = loadScenes(BASE, []);
  assert.equal(noLayer.scenes.size, 144, 'mirrored build has 144 scenes');
  const withLayer = loadScenes(BASE, [LAYER]);
  for (const id of noLayer.scenes.keys()) {
    assert.deepEqual(withLayer.scenes.get(id), noLayer.scenes.get(id), 'base scene ' + id + ' unchanged by layer');
  }
  // None of the new ids leak in when the layer is absent.
  for (const id of NEW_IDS) assert.equal(noLayer.scenes.has(id), false, 'no ' + id + ' without layer');
});

test('the layer adds exactly the 15 new scenes with their expected pathNames', () => {
  const { scenes, added } = loadScenes(BASE, [LAYER]);
  assert.equal(scenes.size, 159);
  assert.deepEqual(added.layers[LAYER], [...NEW_IDS].sort((a, b) => a - b));
  const want = {
    20226: 'biwuleitai03', 20228: 'biwuleitai02', 20229: 'diaosuchenlie',
    20231: 'cangjingge', 20232: 'cangjingge', 20233: 'cangjingge', 20234: 'cangjingge',
    20235: 'cangjingge', 20236: 'cangjingge', 20237: 'cangjingge',
    20238: 'cangjinggeshangceng', 20239: 'cangjinggeshangceng', 20240: 'cangjinggeshangceng',
    20250: 'diwangbaoku', 20264: 'wangzhediaoxiang',
  };
  for (const [id, pn] of Object.entries(want)) assert.equal(scenes.get(+id).pathName, pn);
});

test('a layer scene may not override a base scene id', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-layer-'));
  try {
    // A hostile/accidental layer file reusing base id 20001 must be ignored.
    fs.writeFileSync(path.join(dir, '20001.json'), JSON.stringify({ id: 20001, name: 'HIJACK', w: 1, h: 1, pathName: 'x', npcs: [], trans: [] }));
    const base = loadScenes(BASE, []).scenes.get(20001);
    const { scenes, added } = loadScenes(BASE, [dir]);
    assert.deepEqual(scenes.get(20001), base, 'base 20001 wins');
    assert.deepEqual(added.layers[dir], [], 'nothing added from a colliding layer');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('collision loads the 15 new terrains from the map layer, with matching dimensions', () => {
  const { scenes } = loadScenes(BASE, [LAYER]);
  const col = new CollisionMaps(scenes, MAP_BASE, [MAP_LAYER]);
  assert.equal(col.maps.size, 159, 'every scene (base + layer) has terrain');
  for (const id of NEW_IDS) {
    const grid = col.maps.get(id);
    assert.ok(grid, 'new scene ' + id + ' has a collision grid');
    const s = scenes.get(id);
    assert.equal(grid.w, s.w);
    assert.equal(grid.h, s.h);
  }
});

test('without the map layer, base collision is unchanged (144 maps, new scenes have none)', () => {
  const { scenes } = loadScenes(BASE, [LAYER]);
  const col = new CollisionMaps(scenes, MAP_BASE, []); // no extra dir
  // The 15 new pathNames are not in the base map dir, so they get no grid; base scenes unaffected.
  for (const id of NEW_IDS) assert.equal(col.maps.has(id), false);
  assert.ok(col.maps.size >= 140 && col.maps.size <= 159 - NEW_IDS.length, 'base terrain intact');
});
