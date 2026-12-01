// Grant the admin "VIP" package to one character: max level, all skills of its sect at max level,
// full meridians, the VIP gear set (server/data/vip-gear.json) worn, five top mounts fully grown with
// VIP mount gear, the "Võ Lâm Chí Tôn" title, currency and consumables.
// Usage: [MYSQL_URL=...] node server/scripts/make-vip.cjs <account-or-character-name>
// The live server rewrites every character on each checkpoint, so STOP THE SERVER FIRST:
//   systemctl stop mongchiton && node server/scripts/make-vip.cjs hanh && systemctl start mongchiton
const fs = require('node:fs');
const path = require('node:path');
const { MAX_LEVEL } = require('../src/gameplay/progression.cjs');
const growth = require('../src/gameplay/mount-growth.cjs');
const skills = require('../data/skills.json');
const meridianCfg = require('../data/meridian.json');
const vipGear = require('../data/vip-gear.json').items;
const { itemDefinitions } = require('../src/gameplay/inventory.cjs');

const MOUNTS = [12662, 20041, 20067, 20076, 30006]; // Long Lân (Truyền Thuyết), Thanh Long (Hiên Viên), Hỗn Độn, Bạch Trạch, Nghịch Thuỷ Thần
const MOUNT_SKILLS = [54004, 54005, 54006, 54007, 54008, 55002, 55005];
const BAG = [[1201, 999], [900001, 99], [900002, 99], [1010, 999], [1011, 999], [1007, 999], [1008, 999], [1009, 99], [1230, 99], [2022, 99]];

function makeVip(r) {
  // Level, attributes and currency.
  r.level = MAX_LEVEL; r.exp = 0;
  r.free = 10 + 5 * (MAX_LEVEL - 1) - (r.points || []).reduce((a, b) => a + b, 0);
  r.copper = 999_999_999;
  r.wallet = { gold: 99_999_999, locked: 99_999_999 };
  r.zhenqi = { now: 1_000_000, max: 1_000_000 };

  // Every skill of the character's sect plus the shared ones (couple skills need a spouse and are skipped).
  r.known ||= {};
  for (const s of skills) if ((s.party === 0 || s.party === r.party) && s.tab !== 5) {
    const slot = r.known[s.id]?.slot || 0;
    r.known[s.id] = { level: MAX_LEVEL, slot };
  }

  // Meridians: both tiers opened, all eight Khí Hải done, Long Châu and Hộ Thể maxed.
  const award = (tier, branch) => meridianCfg.nodes.find(n => n.tier === tier && n.branch === branch && n.id % 100 === 1).id;
  r.meridian = {
    tier: 1,
    process: Array.from({ length: 8 }, (_, i) => award(1, i + 1)),
    qihai: meridianCfg.qihai.map(q => ({ done: true, zhufu: q.maxZhufu })),
    longChauUsed: meridianCfg.longChauMax, hoThe: true, nextActionAt: 0,
  };

  // Gear: worn slots get the VIP set, previous worn items move to the bag; bag gets consumables.
  r.inventory ||= { pages: 1, slots: [], cooldown: 0, originalCatalogVersion: 1 };
  const inv = r.inventory;
  inv.pages = 10;
  const wornGear = vipGear.filter(g => g.position < 21);
  const displaced = inv.slots.filter(it => it.slot < 100);
  inv.slots = inv.slots.filter(it => it.slot >= 100 && !vipGear.some(g => g.id === it.id));
  const free = () => { for (let s = 100; s < 100 + inv.pages * 30; s++) if (!inv.slots.some(it => it.slot === s)) return s; throw Error('bag full'); };
  for (const it of displaced) if (!vipGear.some(g => g.id === it.id)) inv.slots.push({ ...it, slot: free() });
  for (const g of wornGear) inv.slots.push({ slot: g.position, id: g.id, count: 1 });
  for (const [id, count] of BAG) {
    if (!itemDefinitions.some(d => d.id === id)) continue;
    const have = inv.slots.find(it => it.slot >= 100 && it.id === id);
    if (have) have.count = Math.max(have.count, count); else inv.slots.push({ slot: free(), id, count });
  }

  // Mounts: fully grown, best quality, VIP mount gear on each; ride the first.
  const mountGear = vipGear.filter(g => g.position >= 21).map(g => ({ slot: g.position, id: g.id, count: 1 }));
  const keep = (r.mounts?.list || []).filter(m => !MOUNTS.includes(m.horseId));
  let nextId = Math.max(1, r.mounts?.nextId || 1, ...keep.map(m => m.id + 1));
  const list = [...keep];
  for (const horseId of MOUNTS) {
    const m = growth.prepare({ id: nextId++, horseId, grade: 1 });
    Object.assign(m, {
      grade: growth.rules.maxGrade, exp: 0, quality: 3, savvy: growth.rules.maxSavvy,
      pots: Array(4).fill(growth.rules.maxPot), potMax: Array(4).fill(growth.rules.maxPot), extra: [0, 0, 0, 0], apt: [0, 0, 0, 0],
      dream: growth.rules.maxDream, spirit: 100, skills: MOUNT_SKILLS.slice(), skillVersion: 1, gear: mountGear.map(g => ({ ...g })),
    });
    list.push(m);
  }
  r.mounts = { maxSlot: Math.max(growth.rules.maxSlots, list.length), rideId: list[keep.length].id, fightId: 0, nextId, list };

  // Exclusive title, shown on the head (titles.cjs definition 3).
  r.vipTitle = true;
  r.titles = { showAll: true, hidden: [] };
  if (r.combat) { r.combat.hp = 1e9; r.combat.mp = 1e9; } // clamped to the new max on login
  return r;
}

(async () => {
  const who = process.argv[2];
  if (!who) throw Error('usage: make-vip.cjs <account-or-character-name>');
  if (process.env.MYSQL_URL) {
    const mysql = require('mysql2/promise');
    const pool = mysql.createPool({ uri: process.env.MYSQL_URL, connectionLimit: 1 });
    try {
      const [rows] = await pool.execute('SELECT id, state_json FROM characters WHERE account = ? OR name = ?', [who, who]);
      if (rows.length !== 1) throw Error(`expected exactly one character for "${who}", found ${rows.length}`);
      const r = typeof rows[0].state_json === 'string' ? JSON.parse(rows[0].state_json) : rows[0].state_json;
      makeVip(r);
      await pool.execute('UPDATE characters SET state_json = ? WHERE id = ?', [JSON.stringify(r), rows[0].id]);
      console.log('VIP granted to', r.id, r.name, `(account ${r.account})`);
    } finally { await pool.end(); }
  } else {
    const file = process.env.STATE_FILE || path.join(__dirname, '../storage/state.json');
    const db = JSON.parse(fs.readFileSync(file, 'utf8'));
    const matches = db.roles.filter(r => r.account === who || r.name === who);
    if (matches.length !== 1) throw Error(`expected exactly one character for "${who}", found ${matches.length}`);
    makeVip(matches[0]);
    fs.writeFileSync(file + '.tmp', JSON.stringify(db), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
    console.log('VIP granted to', matches[0].id, matches[0].name);
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { makeVip };
