// server/data/item-assets.json (server/scripts/item-assets.cjs) and its loader server/src/data/items.cjs.
const { test } = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { Writer } = require('../src/network/codec.cjs');
const { World } = require('../src/world/world.cjs');
const items = require('../src/data/items.cjs');
const createInventory = require('../src/gameplay/inventory.cjs');
const createDrops = require('../src/gameplay/drops.cjs');

const ROOT = path.resolve(__dirname, '../..');
const H5 = path.join(ROOT, 'client/cdn-mct.tepaylink.vn/h5');
const doc = require('../data/item-assets.json');
const absent = new Set(require('../../resolved-data/cdn-absent.json').paths);
const RES = require('../config/resources.json');
const reseName = logical => {
  const h = crypto.createHash('sha256').update(Buffer.from(RES.k, 'hex')).update('n').update(logical.toLowerCase()).digest().subarray(0, 16).toString('hex');
  return `rese/${RES.g}/${h.slice(0, 2)}/${h.slice(2)}.vres`;
};
const onDisk = rel => fs.existsSync(path.join(H5, rel));
const avatarOk = logical => onDisk(reseName(logical)) || absent.has(reseName(logical));
const plainOk = rel => onDisk(rel) || absent.has(rel);

test('the loader fills only what the catalog lacks, so original-items.json and the captures win', () => {
  const sample = doc.items.find(i => i.id === 102301); // prestige equipment: quality 3 from the table
  assert.equal(sample.quality, 3);
  const [kept] = items.merge([{ id: 102301, name: 'Tên khác', icon: 1, iconBig: 2304, limitGrade: 7 }]);
  assert.equal(kept.name, 'Tên khác', 'a name already in the catalog is kept');
  assert.equal(kept.icon, 1, 'an icon already in the catalog is kept');
  assert.equal(kept.limitGrade, 7, 'a level already in the catalog is kept');
  assert.equal(kept.quality, 3, 'a missing quality is filled');
  assert.match(kept.desc, /Trang bị cấp 40/, 'a missing description is filled');
  // A big icon is only replaced when the catalog's one has no file and the table's one does.
  const [doll] = items.merge([{ id: 9102, name: 'x', icon: 3748, iconBig: 3748 }]);
  assert.equal(fs.existsSync(path.join(H5, 'res/data/ico_big/ico3748.png')), false);
  assert.equal(doll.iconBig, 3753, 'dazuo.json names the big icon that exists');
  const [same] = items.merge([{ id: 1001, name: 'x', icon: 9, iconBig: 2270 }]);
  assert.equal(same.iconBig, 2270);
  const [unknown] = items.merge([{ id: 987654321, name: 'local' }]);
  assert.deepEqual(unknown, { id: 987654321, name: 'local' });
  // The project catalog (before the optional publisher layer, which legitimately overrides these ids):
  // every original-items.json row keeps its own values.
  const defs = new Map(createInventory.coreDefinitions.map(d => [d.id, d]));
  for (const row of require('../data/original-items.json').items) {
    const d = defs.get(row.id);
    if (!d || d.name !== row.name) continue; // an id another source owns first
    for (const [k, v] of Object.entries(row)) assert.deepEqual(d[k], v, `${row.id}.${k}`);
  }
});

test('every icon and avatar the catalog references is in the mirror or a known CDN 404', () => {
  for (const it of doc.items) for (const [file, state] of Object.entries(it.files)) {
    assert.notEqual(state, 'missing', `${it.id} ${file}`);
    if (file.startsWith('res/')) assert.equal(plainOk(file), true, file);
    else assert.equal(avatarOk(file), true, file);
  }
  for (const d of createInventory.itemDefinitions) {
    // Present on disk, or a known CDN 404 (the publisher catalog references icons that genuinely 404).
    if (d.icon) assert.ok(plainOk(`res/data/ico_jpg/icon_${d.icon}.jpg`), `${d.id} small icon ${d.icon}`);
  }
  // The client renders an item's avatar only through a kind-5 look (section 2 above), never the S240
  // `model` field, so only the project's look-bearing items need the avatar file. (Publisher defs carry
  // a model id as a definition field the mirror client does not draw.)
  for (const d of createInventory.coreDefinitions) {
    if (d.model) assert.ok(avatarOk(`data/avatar/clothes/mid${d.model}.tse`), `${d.id} model ${d.model}`);
  }
  for (const m of doc.ground.money) assert.ok(onDisk(reseName(m.file)), `money pile ${m.file}`);
  for (const l of doc.looks) for (const f of Object.keys(l.files)) assert.ok(avatarOk(`data/avatar/${f}.tse`), f);
  for (const [id, m] of Object.entries(doc.mounts)) assert.ok(avatarOk(`data/avatar/clothes/mid${m.model}.tse`), `mount ${id}`);
});

test('no invented ids: every catalogued id appears in the source it cites', () => {
  const cache = new Map();
  const text = file => { if (!cache.has(file)) cache.set(file, fs.readFileSync(path.join(ROOT, file), 'utf8')); return cache.get(file); };
  const live = fs.existsSync(path.join(ROOT, 'resolved-data/item-assets-live.json')) ? text('resolved-data/item-assets-live.json') : '';
  // build:<b> data/<table>.json#... -> resolved-data/client-data-<b>/<table>.json (mountfight keeps only its models).
  const buildTable = src => {
    const [, b, name] = /^build:(\w+) data\/([\w-]+)\.json/.exec(src);
    return `resolved-data/client-data-${b}/${name === 'mountfight' ? 'mountfight-models' : name}.json`;
  };
  for (const it of doc.items) {
    assert.ok(it.sources.length > 0, `${it.id} has a source`);
    for (const src of it.sources) {
      let file;
      if (src.startsWith('capture:')) file = /\(([^)#\s]+)/.exec(src)[1];
      else if (src.startsWith('table:')) file = 'resolved-data/' + /^table:([^#]+)/.exec(src)[1];
      else if (src.startsWith('build:')) {
        assert.match(live, new RegExp(`"id":\\s*${it.id}\\b`), `${it.id} in item-assets-live.json`);
        file = buildTable(src);
      }
      else assert.fail(`${it.id}: unknown source ${src}`);
      assert.match(text(file), new RegExp(`\\b${it.id}\\b`), `${it.id} appears in ${file}`);
    }
    for (const k of Object.keys(it.src)) assert.ok(it.sources.includes(it.src[k]), `${it.id}.${k} cites one of its sources`);
    for (const k of it.inferred || []) assert.ok(it[k] !== undefined, `${it.id}.${k} inferred and present`);
  }
  // Mounts: the mirror table, or the newer build's copied table for ids the mirror lacks.
  const mirrorMounts = JSON.parse(text('resolved-data/client-data/mountfight.json')).models;
  for (const [id, m] of Object.entries(doc.mounts)) {
    if (mirrorMounts[id]) { assert.deepEqual([m.name, m.model], mirrorMounts[id].slice(0, 2), `mount ${id}`); continue; }
    assert.ok(m.src.startsWith('build:'), `mount ${id} cites a build`);
    assert.deepEqual([m.name, m.model], JSON.parse(text(buildTable(m.src))).models[id].slice(0, 2), `mount ${id} in its build table`);
  }
  // Models only come from tables that name them.
  for (const it of doc.items.filter(i => i.model)) assert.ok(['capture:', 'table:client-data/weapon.json', 'build:'].some(p => it.src.model.startsWith(p)), `${it.id} model source`);
});

test('item records carry the catalog quality, and S1442 tells the client the def colours', () => {
  const packets = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ id, b: w.bytes() }); };
  const inv = createInventory({ send, save: () => {}, self: () => {}, sheet: () => {} });
  const ws = { role: { id: 1, level: 50, inventory: { pages: 1, slots: [{ slot: 100, id: 102301, count: 1 }, { slot: 101, id: 1001, count: 3 }], originalCatalogVersion: 2 } } };
  inv.login(ws);
  assert.equal(packets.some(p => p.id === 1442), false, 'the login sequence is unchanged; DefMore follows scene ready');
  inv.qualities(ws);
  const list = packets.find(p => p.id === 241 && p.b[0] === 2).b;
  // u8 kind, u8 pages, u16 n, then per record i16 slot, i32 id, i32 count, u8 quality ...
  assert.equal(list.readInt32BE(6), 102301);
  assert.equal(list[14], 3, 'green prestige equipment');
  assert.equal(list.readInt32BE(6 + 27), 1001);
  assert.equal(list[14 + 27], 0, 'no known quality stays 0');
  const more = packets.find(p => p.id === 1442).b;
  const n = more.readUInt16BE(0), ids = [];
  for (let i = 0; i < n; i++) ids.push(more.readInt32BE(2 + i * 6));
  assert.ok(ids.includes(102301) && ids.includes(3006));
  assert.equal(more[2 + n * 6 + ids.indexOf(3006)], 4, 'Chùy tím is purple');
  assert.equal(more.length, 2 + n * 6 + n + n * 3, 'DefMore body fully laid out');
  // Item descriptions fall back to the client table text (C269 -> S249).
  packets.length = 0;
  const b = Buffer.alloc(4); b.writeInt32BE(102301);
  inv.handle(ws, 269, b);
  // The description is the catalog def's text: the captured "(Trang bị cấp 40)" line, or — when the
  // optional publisher layer overrides this id — its authoritative description.
  assert.match(packets.find(p => p.id === 249).b.toString('utf8'), /Trang bị cấp 40|khảm/);
});

test('ground drops send the catalog ground model and quality', () => {
  const packets = [];
  const send = (ws, id, fn) => { const w = new Writer(); fn(w); packets.push({ ws, id, b: w.bytes() }); };
  const world = new World({ enter: () => {}, leave: () => {} });
  const defs = createInventory.itemDefinitions.map(d => d.id === 2014 ? { ...d, ground: 2828, quality: 4 } : d);
  const drops = createDrops({ send, world, save: () => {}, notice: () => {}, random: () => 0, itemDefs: defs, grant: () => true });
  const ws = { ready: true, role: { id: 1, party: 1, level: 50, scene: 20001, x: 80, y: 20 } };
  ws.entity = { id: 1, scene: 20001, x: 80, y: 20, peer: ws };
  world.add(ws.entity);
  const list = drops.killed(ws, { id: 5, cfgId: 1000, level: 50, exp: 1, x: 80, y: 20, entity: { scene: 20001 } });
  const shown = packets.filter(p => p.id === 250).map(p => {
    // u16 n, u32 id, u8 fresh, i16 x, i16 y, i32 item, i32 count, u8 quality, i32 avatar, str label, u8 flags
    const b = p.b, label = b.readUInt16BE(24);
    return { item: b.readInt32BE(11), quality: b[19], avatar: b.readInt32BE(20), label: b.toString('utf8', 26, 26 + label) };
  });
  assert.deepEqual(list.map(i => i.itemId), [2014, 1001, 1201]);
  const drug = shown.find(s => s.item === 2014);
  assert.equal(drug.avatar, 2828, 'the def ground model is drawn');
  assert.equal(drug.quality, 4, 'the def quality colours the label when the drop rule names none');
  for (const s of shown.filter(s => s.item !== 2014)) assert.equal(s.avatar, items.groundAvatar(s.item), 'no known model: label only');
  assert.equal(items.groundAvatar(1001), 0);
});

test('worn gear with a catalog look fills its look kind, and equipping it re-sends S116', () => {
  const { entries } = require('../src/gameplay/appearance.cjs');
  const def = createInventory.itemDefinitions.find(d => d.id === 900101); // local sword, position 1
  const saved = def.look;
  def.look = { kind: 5, avatar: 10111 };
  try {
    const role = { known: {}, look: [], inventory: { pages: 1, slots: [{ slot: 100, id: 900101, count: 1 }], originalCatalogVersion: 2 } };
    assert.equal(entries(role).some(e => e.kind === 5), false, 'in the bag it is not drawn');
    const looks = [];
    const inv = createInventory({ send: () => {}, save: () => {}, self: () => {}, sheet: () => {}, look: ws => looks.push(entries(ws.role)) });
    const ws = { role };
    const b = Buffer.alloc(5); b.writeInt16BE(100, 0); b[2] = 1;
    inv.handle(ws, 261, b);
    assert.equal(role.inventory.slots[0].slot, 1, 'worn');
    assert.deepEqual(looks.at(-1).filter(e => e.kind === 5), [{ kind: 5, avatar: 10111 }]);
    // Something the server already draws in that kind wins.
    assert.deepEqual(entries({ ...role, look: [{ kind: 5, avatar: 777820 }] }).filter(e => e.kind === 5), [{ kind: 5, avatar: 777820 }]);
    // Gear without a model leaves the look as it was, with no extra S116.
    def.look = saved; looks.length = 0;
    const off = Buffer.alloc(5); off.writeInt16BE(1, 0); off[2] = 2;
    inv.handle(ws, 261, off);
    assert.equal(looks.length, 0);
    assert.equal(entries(role).some(e => e.kind === 5), false);
  } finally { def.look = saved; }
});

// PART 2: the only items any client table ties to an in-world model are the eight cung (bow) and
// seven ống tiêu (flute), whose avatar is weapon.json bow[].avatar / dongxiao[].avatar. The client
// never says which look kind draws them, so the kind is inferred 5 (the one back-layer kind whose
// file signature, clothes/mid<n> + clothes/midm<n>, these items match; a kind-1 hand weapon ships
// mid only). See docs/ITEM-ASSETS.md §2.
test('the cung and ống tiêu are the only items with a model, each a sourced kind-5 look', () => {
  const weapon = require('../../resolved-data/client-data/weapon.json');
  const modelItems = new Map([...weapon.bow, ...weapon.dongxiao].map(r => [r.itemId, r.avatar]));
  const withModel = doc.items.filter(i => i.model);
  assert.equal(withModel.length, modelItems.size, 'exactly the 15 binh-khí items carry a model');
  for (const it of withModel) {
    assert.deepEqual(it.look, { kind: 5, avatar: modelItems.get(it.id) }, `${it.id} look`);
    assert.equal(it.look.avatar, it.model, `${it.id} look avatar is its model`);
    assert.ok((it.inferred || []).includes('look'), `${it.id} look is marked inferred`);
    assert.ok(it.sources.includes(it.src.look), `${it.id} look cites a source`);
  }
  // The merged catalog carries the look, and no non-model item invents one.
  const defs = createInventory.itemDefinitions;
  assert.equal(defs.filter(d => d.look).length, withModel.length, 'only sourced-model items gain a look');
  assert.equal(defs.find(d => d.id === 2014).look, undefined, 'a plain consumable stays label-only');
});

test('every cung/ống tiêu look avatar has its kind-5 files in the mirror or a known 404', () => {
  const looks = createInventory.itemDefinitions.filter(d => d.look?.kind === 5);
  assert.equal(looks.length, 15);
  for (const d of looks)
    for (const f of [`clothes/mid${d.look.avatar}`, `clothes/midm${d.look.avatar}`])
      assert.equal(avatarOk(`data/avatar/${f}.tse`), true, `${d.id} ${f}`);
});

test('using a cung or ống tiêu shows its kind-5 look on the character and clears when put away', () => {
  const { entries } = require('../src/gameplay/appearance.cjs');
  const createWeapon = require('../src/gameplay/weapon.cjs');
  const weapon = require('../../resolved-data/client-data/weapon.json');
  const bowAvatar = weapon.bow.find(r => r.id === 1).avatar;
  const xiaoAvatar = weapon.dongxiao.find(r => r.id === 1).avatar;
  const role = { id: 7, name: 'A', level: 80, copper: 0, known: {}, look: [], inventory: { pages: 1, slots: [] } };
  const ws = { ready: true, role };
  const w = createWeapon({ send: () => {}, save: () => {}, inventory: { snapshot: () => {} } });
  w.grant(role, 'bow', 1);
  assert.equal(entries(role).some(e => e.kind === 5), false, 'owned but not in use is not drawn');
  w.handle(ws, 784, Buffer.from([3, 1]));
  assert.deepEqual(entries(role).filter(e => e.kind === 5), [{ kind: 5, avatar: bowAvatar }], 'in use -> kind 5');
  w.handle(ws, 784, Buffer.from([3, 0]));
  assert.equal(entries(role).some(e => e.kind === 5), false, 'put away -> cleared');
  // The flute uses the same back slot.
  w.grant(role, 'xiao', 1);
  w.handle(ws, 788, Buffer.from([4, 1]));
  assert.deepEqual(entries(role).filter(e => e.kind === 5), [{ kind: 5, avatar: xiaoAvatar }], 'flute in use -> kind 5');
  // A worn body-slot look still wins the back slot over the binh-khí look.
  role.weapon.xiao.visible = true;
  assert.deepEqual(entries({ ...role, look: [{ kind: 5, avatar: 10131 }] }).filter(e => e.kind === 5), [{ kind: 5, avatar: 10131 }]);
});
