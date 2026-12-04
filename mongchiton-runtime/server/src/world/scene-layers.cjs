// Additive scene loading. The base directory (resolved-data/scene, the 144 scenes of the mirrored
// build 7c1bebf98598) is authoritative and loaded first. Optional layer directories (e.g. the
// newer build 29ee050459b0's extra scenes) are loaded afterwards and may ONLY add scene ids the base
// does not already have — a layer never overrides or mutates an existing scene, so the mirrored
// build's scene set stays byte-for-byte unchanged whether or not a layer is present.
const fs = require('node:fs');
const path = require('node:path');

function readScene(dir, f) {
  return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
}

// Returns { scenes: Map<id, scene>, added: { base: [ids], layers: { dir: [ids] } } }.
function loadScenes(baseDir, layerDirs = []) {
  const scenes = new Map();
  const added = { base: [], layers: {} };
  for (const f of fs.readdirSync(baseDir)) {
    if (!f.endsWith('.json')) continue;
    const s = readScene(baseDir, f);
    scenes.set(s.id, s);
    added.base.push(s.id);
  }
  for (const dir of layerDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const ids = [];
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const s = readScene(dir, f);
      if (scenes.has(s.id)) continue; // base wins: never touch an existing scene
      scenes.set(s.id, s);
      ids.push(s.id);
    }
    added.layers[dir] = ids.sort((a, b) => a - b);
  }
  return { scenes, added };
}

module.exports = { loadScenes };
