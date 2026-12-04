// Builds server/data/item-assets.json (visual and descriptive data per item id, read out of the
// client) and resolved-data/item-asset-coverage.json (what the mirror has and lacks).
// Usage: node server/scripts/item-assets.cjs        (no network; reads the mirror and the tables)
//
// Nothing here is invented: every value is copied from a captured or decrypted source and every
// field family records where it came from (`src`). A value derived by a rule (a quality read out of
// an item name, a level read out of a description) carries `inferred: [field, ...]` and the rule is
// in RULES below. See docs/ITEM-ASSETS.md for how the client uses each field.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '../..');
const H5 = path.join(ROOT, 'client/cdn-mct.tepaylink.vn/h5');
const CD = path.join(ROOT, 'resolved-data/client-data');
const OUT = path.join(ROOT, 'server/data/item-assets.json');
const COVERAGE = path.join(ROOT, 'resolved-data/item-asset-coverage.json');
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const table = n => JSON.parse(fs.readFileSync(path.join(CD, n + '.json'), 'utf8'));

// ---------- the mirror ----------
const RES = read('server/config/resources.json');
const KEY = Buffer.from(RES.k, 'hex');
const absent = new Set(read('resolved-data/cdn-absent.json').paths);
const rese = new Set();
const reseDir = path.join(H5, 'rese', String(RES.g));
for (const d of fs.readdirSync(reseDir)) for (const f of fs.readdirSync(path.join(reseDir, d))) rese.add(`rese/${RES.g}/${d}/${f}`);
// fetch-assets.cjs reseName(): avatars are encrypted under a hashed name.
const reseName = logical => {
  const h = crypto.createHash('sha256').update(KEY).update('n').update(logical.toLowerCase()).digest().subarray(0, 16).toString('hex');
  return `rese/${RES.g}/${h.slice(0, 2)}/${h.slice(2)}.vres`;
};
const avatarFile = (dir, name) => `data/avatar/${dir}/${name}.tse`;
// 'present' (in the mirror), 'absent' (the CDN answers 404, cdn-absent.json) or 'missing'.
function plainState(rel) { return fs.existsSync(path.join(H5, rel)) ? 'present' : absent.has(rel) ? 'absent' : 'missing'; }
function avatarState(logical) { const f = reseName(logical); return rese.has(f) ? 'present' : absent.has(f) ? 'absent' : 'missing'; }
const iconPath = n => `res/data/ico_jpg/icon_${n}.jpg`;
const bigPath = n => `res/data/ico_big/ico${n}.png`;

// ---------- client constants (decoded string tables, build 7c1bebf98598) ----------
// chunk-JDZN5XQZ `Wt` (tooltip slot names) and `et` (position -> internal slot name), `I` (quality
// colours), `Kt` (sect names).
const SLOT_NAMES = ['', 'Vũ Khí', 'Kỳ Binh', 'Y Phục', 'Bao Tay', 'Dây Lưng', 'Giày', 'Trang Sức', 'Dây Chuyền', 'Nhẫn', 'Thủ Trạc', 'Ngọc Bội', 'Phi Phong', 'Đặc Thù', 'Thần Khí'];
const SLOT_KEYS = ['', '武器', '骑战武器', '衣服', '护手', '护腰', '靴子', '头饰', '项链', '戒指', '手镯', '腰坠', '披风', '特殊', '神器', '玉佩', '玉佩', '游龙之刃', '轩辕剑', '弓', '', '鞍具', '缰绳', '蹬具', '蹄铁'];
const QUALITY_COLORS = ['#ffffff', '#ffffff', '#1e90ff', '#00ff00', '#9933fa', '#ffd700', '#ffd700'];
// main.js `D9` ground label colours (index = S250 quality).
const GROUND_COLORS = ['#ffffff', '#ffffff', '#1e90ff', '#00ff00', '#da70d6'];
// main.js `K9`: the money pile the client draws for item -1 (S250), by count.
const MONEY_PILES = [{ below: 100, eid: 0xb0c }, { below: 500, eid: 0xb0d }, { from: 500, eid: 0xb0e }];

const RULES = {
  qualityFromName: 'An item name ending in a colour word maps onto the client quality colour table (chunk-JDZN5XQZ `I`, the same order as the ground label colours main.js `D9`): Lam (blue) 2, Lục (green) 3, Tím (purple) 4. The four forge hammers 3003-3006 (prestige.json) are the only family named this way: "Chùy thường/Lam/lục/tím".',
  qualityFromDesc: 'prestige.json equipment rows say "trang bị Lục thêm 4 dòng thuộc tính" (green equipment, four extra lines): Lục is quality 3 in the same colour table.',
  levelFromDesc: 'prestige.json equipment rows open with "(Trang bị cấp 40)": limitGrade 40.',
  positionFromId: 'Equipment ids are 1<pp><g><nn>: pp is the equip position. Confirmed by every captured row that carries both (wedding.json 60100-60802 do not follow it; they carry their position explicitly) and by vip-gear.json, which borrows exactly these icons for exactly these slots.',
};

// ---------- collect ----------
const items = new Map();
function put(id, source, fields, inferred) {
  id = Number(id);
  if (!Number.isInteger(id) || id <= 0) return;
  const it = items.get(id) || { id, src: {} };
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || v === '' || (typeof v === 'number' && Number.isNaN(v))) continue;
    if (it[k] !== undefined) continue; // first source wins (sources are added best-first)
    it[k] = v;
    it.src[k] = source;
    if (inferred?.includes(k)) (it.inferred ||= []).push(k);
  }
  (it.sources ||= []).includes(source) || it.sources.push(source);
  items.set(id, it);
}
const STATS = ['attack', 'defence', 'crit', 'dodge', 'attackSpeed', 'moveSpeed', 'hp', 'mp', 'sp'];
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));

// 1. Captured S240 definitions (the original server's own item records).
const mall = read('resolved-data/original-mall.json');
const mallSrc = `capture:S240 ${mall.source} build ${mall.build} (resolved-data/original-mall.json)`;
const mallRows = new Map();
for (const t of mall.tabs) for (const r of t.rows) if (!mallRows.has(r.itemId)) mallRows.set(r.itemId, { ...r, tab: t.tab });
for (const d of mall.items) {
  const row = mallRows.get(d.id);
  put(d.id, mallSrc, {
    name: d.name, icon: d.icon, iconBig: d.iconBig, kind: d.kind, position: d.position, limitGrade: d.limitGrade, party: d.party,
    stack: d.stack, flags: d.flags, buyPrice: d.buyPrice, salePrice: d.salePrice, durability: d.durability, model: d.model,
    drugType: d.drugType, drugValue: d.drugValue, coolingTime: d.coolingTime, menu: d.menu,
    ...Object.fromEntries(STATS.map(k => [k, d[k]]).filter(([, v]) => v)),
  });
  if (row) put(d.id, `capture:S851 ${mall.source} (resolved-data/original-mall.json tabs)`, { desc: row.desc, mallPrice: row.price, mallTab: row.tab, mallEffect: row.effect || undefined });
}
const mountItems = read('resolved-data/mount-items.json');
for (const d of mountItems) put(d.id, 'capture:S240 (resolved-data/mount-items.json)', {
  name: d.name, icon: d.icon, iconBig: d.iconBig, kind: d.kind, position: d.position, limitGrade: d.limitGrade, party: d.party,
  stack: d.stack, flags: d.flags, buyPrice: d.buyPrice, salePrice: d.salePrice, durability: d.durability, model: d.model,
});

// 2. Decrypted client tables (resolved-data/client-data, build 7c1bebf98598).
const T = n => `table:client-data/${n}`;
for (const [id, r] of Object.entries(table('dazuo').items)) put(id, T('dazuo.json#items'), { name: r.name, icon: r.icon, iconBig: r.iconBig });
for (const r of table('mentor').shop) put(r.item, T('mentor.json#shop'), { name: r.name, icon: r.icon, iconBig: r.iconBig, desc: r.desc, useDesc: r.useDesc });
for (const r of table('prestige').shop) {
  const equip = /^1\d{5}$/.test(String(r.item));
  const level = /\(Trang bị cấp (\d+)\)/.exec(r.desc || '');
  put(r.item, T('prestige.json#shop'), {
    name: r.name, icon: r.icon, iconBig: r.iconBig, desc: r.desc, useDesc: r.useDesc,
    limitGrade: level ? Number(level[1]) : undefined,
    quality: /trang bị Lục/.test(r.desc || '') ? 3 : undefined,
    position: equip ? Number(String(r.item).slice(1, 3)) : undefined,
    kind: equip ? 2 : undefined,
  }, ['limitGrade', 'quality', 'position', 'kind']);
  const hammer = /^Chùy (thường|Lam|lục|tím)$/i.exec(r.name);
  if (hammer) put(r.item, T('prestige.json#shop'), { quality: { thường: 1, lam: 2, lục: 3, tím: 4 }[hammer[1].toLowerCase()] }, ['quality']);
}
for (const r of table('wedding').items) put(r.id, T('wedding.json#items'), { name: r.name, icon: r.icon, iconBig: r.iconBig, position: r.position, kind: 2, ...pick(r, STATS) }, ['kind']);
const kungfu = table('kungfu');
for (const r of kungfu.items) put(r.id, T('kungfu.json#items'), { name: r.name, icon: r.icon });
const weapon = table('weapon');
for (const r of weapon.items) put(r.id, T('weapon.json#items'), { name: r.name, icon: r.icon });
for (const r of weapon.arrows) put(r.id, T('weapon.json#arrows'), { name: r.name, icon: r.icon, grade: r.grade });
for (const r of weapon.bowSkills) put(r.id, T('weapon.json#bowSkills'), { name: r.bookName, icon: r.bookIcon });
// The bow/flute avatar is the only item->model link any table gives. The client never maps an item
// to a look kind, but kind 5 (riding-aware back layer) is the one kind whose file signature matches
// these items: it draws clothes/mid<n> standing and clothes/midm<n> riding, and the mirror holds
// both files for every bow and flute, whereas a kind-1 hand weapon (the Hoa Sơn swords) ships mid
// only. So the look kind is inferred 5, the avatar is the captured model (docs/ITEM-ASSETS.md §2).
for (const r of weapon.bow) put(r.itemId, T('weapon.json#bow'), { name: r.name, model: r.avatar, look: { kind: 5, avatar: r.avatar }, attack: r.atk, defence: r.def, crit: r.crit, hp: r.hp, attackSpeed: r.atkSpeed, desc: r.history }, ['look']);
for (const r of weapon.dongxiao) put(r.itemId, T('weapon.json#dongxiao'), { name: r.name, model: r.avatar, look: { kind: 5, avatar: r.avatar }, desc: r.des }, ['look']);
for (const r of table('amulet').amulets.concat(table('amulet').special)) put(r.id, T('amulet.json#amulets'), { grade: r.grade, position: Number(String(r.id).slice(1, 3)), kind: 2 }, ['position', 'kind']);
for (const r of table('amulet').relics) put(r.id, T('amulet.json#relics'), { grade: r.grade });
for (const s of table('shouji').sets) for (const g of s.goods) put(g.id, T('shouji.json#sets.goods'), { name: g.name, collectSet: s.id });
for (const id of table('twitchgift').hammers) put(id, T('twitchgift.json#hammers'), {});

// 3. Newer live build (optional; see docs/ITEM-ASSETS.md). Rows are tagged with their build.
const LIVE = path.join(ROOT, 'resolved-data/item-assets-live.json');
const live = fs.existsSync(LIVE) ? JSON.parse(fs.readFileSync(LIVE, 'utf8')) : null;
for (const r of live?.items || []) put(r.id, r.source, r.fields, r.inferred);

// ---------- derived visuals ----------
// Look kinds (S116 EntityLook / S103 tail): chunk-IHQ6HGSG exports, chunk-MJOOGOQ6 `Pt` composer.
const LOOK_KINDS = {
  1: { part: 'weapon', files: ['clothes/mid{n}'], about: 'Hand weapon; hidden while sitting or wearing kind 7. Hoa Sơn swords use it (main.js wC {10131,10133,10135,10137}).' },
  2: { part: 'mount', files: ['clothes/mid{n}'], about: 'Ridden mount; the body becomes clothes/midm<body>.' },
  3: { part: 'back-2', files: ['clothes/mid{n}'], about: 'Back layer (part 4), behind the body when facing the viewer, in front when facing away.' },
  4: { part: 'back-3', files: ['clothes/mid{n}'], about: 'Back layer (part 5), same depth rule as kind 3.' },
  5: { part: 'back-1', files: ['clothes/mid{n}', 'clothes/midm{n}'], about: 'Back layer (part 3); drawn as midm<n> while riding.' },
  6: { part: 'aura', files: ['effect/eid{n}'], about: 'Effect drawn over the character.' },
  7: { part: 'sit', files: ['effect/eid{n}'], about: 'Sitting/meditation effect; hides weapon and back layers while sitting.' },
  8: { part: 'clothes', files: ['clothes/mid{n}'], about: 'Whole-body costume: replaces the S103 body file (chunk-MJOOGOQ6 `ft`/`Nt`, chunk-VQU7IAVJ recompose).' },
  9: { part: 'weapon (riding)', files: ['clothes/mid{n}'], about: 'Weapon shown only while riding (male file).' },
  10: { part: 'weapon (riding)', files: ['clothes/midf{n}'], about: 'Weapon shown only while riding (female file).' },
  11: { part: 'weapon pair', files: ['clothes/mid{n}', 'clothes/mid{n+1}'], about: 'Weapon with a riding file n and a standing file n+1 (male).' },
  12: { part: 'weapon pair', files: ['clothes/midf{n}', 'clothes/midf{n+1}'], about: 'Weapon with a riding file n and a standing file n+1 (female).' },
  30: { part: 'pet', about: 'Fighting mount horseId (main.js `C6`, drawn beside the owner).' },
  40: { part: 'meridian orb', files: ['effect/eid{n}'], about: 'Meridian core effect (chunk-R36NKMCD 0x28; main.js wb(look,a09)).' },
  41: { part: 'meridian orb', files: ['effect/eid{n}'], about: 'Orbiting meridian orb 1.' },
  42: { part: 'meridian orb', files: ['effect/eid{n}'], about: 'Orbiting meridian orb 2.' },
  43: { part: 'meridian orb', files: ['effect/eid{n}'], about: 'Orbiting meridian orb 3.' },
  50: { part: 'buff mask', about: 'Bit mask of six buff icons over the head (main.js `SC`/`AC`).' },
  51: { part: 'device', about: '1 PC, 2 touch (chunk-VQU7IAVJ `zi`).' },
  52: { part: 'realm', about: 'Cảnh giới badge 1..7 (chunk-VQU7IAVJ `qi`).' },
  53: { part: 'langba', about: 'Lăng Ba trail flags: 1 on foot, 2 mounted (chunk-RULH24N7 `Zn`).' },
  54: { part: 'cike body', about: 'Disguise body id; replaces the body file (chunk-RULH24N7 `Jn`).' },
  55: { part: 'gm', about: '1 marks a GM (chunk-CUU4BHRS).' },
  56: { part: 'pet skin', about: 'Fighting mount skin (main.js `E6`).' },
};
function filesFor(kind, n) {
  const spec = LOOK_KINDS[kind]?.files || [];
  return spec.map(s => s.replace('{n+1}', n + 1).replace('{n}', n));
}

// Hoa Sơn swords: kind 1 avatar, captured in huashan.json from main.js.
const huashan = read('server/data/huashan.json');
const looks = [];
for (const s of huashan.swords) looks.push({ source: 'table:server/data/huashan.json#swords (main.js wC/i8t)', name: s.name, kind: 1, avatar: s.look });

// Mounts: horseId -> [name, avatar, speed] (mountfight.json models), quality where captured.
const mountStats = read('resolved-data/original-mount-stats.json');
const mounts = {};
for (const [horseId, [name, avatar, speed]] of Object.entries(table('mountfight').models)) {
  const cap = mountStats.list.find(m => m.horseId === Number(horseId));
  mounts[horseId] = {
    name, model: avatar, speed, src: T('mountfight.json#models'),
    ...(cap ? { quality: cap.quality, icon: cap.icon, capSrc: 'capture:S1351 (resolved-data/original-mount-stats.json)' } : {}),
    files: { ['mid' + avatar]: avatarState(avatarFile('clothes', 'mid' + avatar)) },
  };
}
// Mounts only the newer build lists; the mirror's table wins for any id it has.
for (const m of live?.mounts || []) {
  if (mounts[m.id]) continue;
  mounts[m.id] = {
    name: m.name, model: m.model, speed: m.speed, src: m.source,
    files: { ['mid' + m.model]: avatarState(avatarFile('clothes', 'mid' + m.model)) },
  };
}

// ---------- assemble ----------
const out = [];
for (const it of [...items.values()].sort((a, b) => a.id - b.id)) {
  const rec = { ...it };
  if (rec.position && rec.kind === 2) rec.slot = SLOT_NAMES[rec.position] || SLOT_KEYS[rec.position] || undefined;
  if (rec.quality !== undefined) rec.color = QUALITY_COLORS[rec.quality];
  const files = {};
  if (rec.icon) files[iconPath(rec.icon)] = plainState(iconPath(rec.icon));
  if (rec.iconBig) files[bigPath(rec.iconBig)] = plainState(bigPath(rec.iconBig));
  if (rec.model) for (const p of ['mid', 'midm', 'midf']) {
    const st = avatarState(avatarFile('clothes', p + rec.model));
    if (st !== 'missing' || p === 'mid') files[avatarFile('clothes', p + rec.model)] = st;
  }
  rec.files = files;
  out.push(rec);
}

const doc = {
  about: 'Visual and descriptive data per item id, read out of the client. Generated by server/scripts/item-assets.cjs; do not edit by hand. '
    + 'Every field records its source in `src`; fields derived by a rule are listed in `inferred` (rules below). '
    + 'server/src/data/items.cjs merges this into the item catalog: a value already in the catalog wins unless it is missing.',
  build: '7c1bebf98598',
  sources: {
    'capture:S240': 'Item definitions the original server sent (packet 240), captured from h5.mongchiton.vn.',
    'capture:S851': 'Kỳ Trân Các rows (packet 851), same capture: desc, mall price.',
    'table:client-data/*': 'Decrypted client tables, resolved-data/client-data (server/scripts/client-data.cjs).',
    'build:29ee050459b0': 'Rows only the newer live build carries (resolved-data/item-assets-live.json).',
  },
  rules: RULES,
  paths: {
    icon: 'res/data/ico_jpg/icon_<icon>.jpg (served at /cdn/res/data/ico_jpg/icon_<icon>.jpg)',
    iconBig: 'res/data/ico_big/ico<iconBig>.png',
    model: 'data/avatar/clothes/mid|midm|midf<model>.tse (encrypted, rese/<g>/<sha>.vres)',
    effect: 'data/avatar/effect/eid<n>.tse',
  },
  slotNames: SLOT_NAMES,
  qualityColors: QUALITY_COLORS,
  ground: {
    about: 'S250 GroundAdd draws `avatar` as effect eid<avatar> and the label in GROUND_COLORS[quality]; <= 0 draws the label only (main.js `$9`/`Yg`). '
      + 'For item -1 (money) the client ignores the server avatar and draws its own pile by count (main.js `K9`). '
      + 'No item ground avatar exists in any client table, capture or build: the original server chose it, and no S250 for an item was captured.',
    labelColors: GROUND_COLORS,
    money: MONEY_PILES.map(p => ({ ...p, file: avatarFile('effect', 'eid' + p.eid), state: avatarState(avatarFile('effect', 'eid' + p.eid)) })),
    item: 0,
  },
  lookKinds: LOOK_KINDS,
  looks: looks.map(l => ({ ...l, files: Object.fromEntries(filesFor(l.kind, l.avatar).map(f => [f, avatarState(`data/avatar/${f}.tse`)])) })),
  mounts,
  items: out,
};
fs.writeFileSync(OUT, JSON.stringify(doc, null, 1) + '\n');

// ---------- coverage ----------
const catalog = require('../src/gameplay/inventory.cjs').itemDefinitions;
const icons = new Set(fs.readdirSync(path.join(H5, 'res/data/ico_jpg')).map(f => +(/^icon_(\d+)\.jpg$/.exec(f) || [])[1]).filter(Boolean));
const bigs = new Set(fs.readdirSync(path.join(H5, 'res/data/ico_big')).map(f => +(/^ico(\d+)\.png$/.exec(f) || [])[1]).filter(Boolean));
const used = { icon: new Set(), iconBig: new Set() };
const rows = [...new Map([...out.map(i => [i.id, i]), ...catalog.map(d => [d.id, { ...items.get(d.id), ...d, catalog: true }])]).values()];
const gaps = { noIcon: [], noIconBig: [], noName: [], modelMissing: [] };
for (const r of rows) {
  if (r.icon) used.icon.add(r.icon);
  if (r.iconBig) used.iconBig.add(r.iconBig);
  const tag = { id: r.id, name: r.name || null };
  if (!r.icon) gaps.noIcon.push({ ...tag, reason: 'no icon id in any source' });
  else if (!icons.has(r.icon)) gaps.noIcon.push({ ...tag, icon: r.icon, state: plainState(iconPath(r.icon)) });
  if (r.iconBig && !bigs.has(r.iconBig)) gaps.noIconBig.push({ ...tag, iconBig: r.iconBig, state: plainState(bigPath(r.iconBig)) });
  if (!r.name) gaps.noName.push({ id: r.id, sources: r.sources || [] });
  if (r.model && avatarState(avatarFile('clothes', 'mid' + r.model)) !== 'present') gaps.modelMissing.push({ ...tag, model: r.model });
}
// Icon files no item references (they may still be used by skills, buffs or UI).
const otherIcons = new Set();
for (const s of table('skilltip').skills) { otherIcons.add(s.a); otherIcons.add(s.g); }
const unreferenced = {
  icon: [...icons].filter(n => !used.icon.has(n)).sort((a, b) => a - b),
  iconBig: [...bigs].filter(n => !used.iconBig.has(n)).sort((a, b) => a - b),
};
const coverage = {
  about: 'Generated by server/scripts/item-assets.cjs. Items = every id in server/data/item-assets.json plus the live item catalog (inventory.cjs). '
    + 'state: present (in the mirror), absent (CDN answers 404, resolved-data/cdn-absent.json), missing (not fetched yet).',
  counts: {
    items: rows.length, assetItems: out.length, catalogItems: catalog.length,
    withIcon: rows.filter(r => r.icon && icons.has(r.icon)).length,
    withIconBig: rows.filter(r => r.iconBig && bigs.has(r.iconBig)).length,
    withModel: rows.filter(r => r.model).length,
    withName: rows.filter(r => r.name).length,
    iconFiles: icons.size, iconBigFiles: bigs.size,
    unreferencedIcon: unreferenced.icon.length, unreferencedIconBig: unreferenced.iconBig.length,
    unreferencedByAnything: unreferenced.icon.filter(n => !otherIcons.has(n)).length + unreferenced.iconBig.filter(n => !otherIcons.has(n)).length,
  },
  gaps,
  unreferencedIcons: unreferenced,
};
fs.writeFileSync(COVERAGE, JSON.stringify(coverage, null, 1) + '\n');
console.log(JSON.stringify(coverage.counts));
console.log('gaps', Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, v.length])));
