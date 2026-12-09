// The admin "VIP" package and its building blocks, shared by server/scripts/make-vip.cjs and the
// admin panel. VIP stats are local balance, not original data.
const { MAX_LEVEL } = require('../gameplay/progression.cjs');
const growth = require('../gameplay/mount-growth.cjs');
const skills = require('../../data/skills.json');
const meridianCfg = require('../../data/meridian.json');
const vipGear = require('../../data/vip-gear.json').items;
const { itemDefinitions } = require('../gameplay/inventory.cjs');

const MOUNTS = [12662, 20041, 20067, 20076, 30006]; // Long Lân (Truyền Thuyết), Thanh Long (Hiên Viên), Hỗn Độn, Bạch Trạch, Nghịch Thuỷ Thần
const MOUNT_SKILLS = [54004, 54005, 54006, 54007, 54008, 55002, 55005];
const BAG = [[1201, 999], [900001, 99], [900002, 99], [1010, 999], [1011, 999], [1007, 999], [1008, 999], [1009, 99], [1230, 99], [2022, 99]];

// The skill window's own groups: tab 1 is 门派绝学 (phái), tab 2 is 江湖绝学 (Giang Hồ), the rest are
// 其他绝学 (khác: cơ bản, bang hội, tuyệt kỹ, Dịch Cân Kinh). Tab 5 is the couple pair, kept apart
// because casting those needs a spouse the local server has no data for.
const SKILL_GROUPS = [
  { key: 'party', name: 'phái', tabs: [1] },
  { key: 'jianghu', name: 'Giang Hồ', tabs: [2] },
  { key: 'other', name: 'khác', tabs: [3, 4, 9, 13, 14, 15] },
  { key: 'couple', name: 'phu thê', tabs: [5] },
];

// Every skill a character may hold: its sect's plus the shared ones.
const grantable = r => skills.filter(s => s.party === 0 || s.party === r.party);
// Skills a character may learn in bulk; couple skills stay out (see SKILL_GROUPS).
const learnable = r => grantable(r).filter(s => s.tab !== 5);

// Both tiers opened, all eight Khí Hải done, Long Châu and Hộ Thể maxed.
function maxMeridian(r) {
  const award = (tier, branch) => meridianCfg.nodes.find(n => n.tier === tier && n.branch === branch && n.id % 100 === 1).id;
  r.meridian = {
    tier: 1,
    process: Array.from({ length: 8 }, (_, i) => award(1, i + 1)),
    qihai: meridianCfg.qihai.map(q => ({ done: true, zhufu: q.maxZhufu })),
    longChauUsed: meridianCfg.longChauMax, hoThe: true, nextActionAt: 0,
  };
}

// Fully grown, best quality, all mount skills. Keeps the mount's id, horseId, gear and any
// potential/aptitude it already earned, so maxing an existing mount never takes stats away.
function growMount(m) {
  growth.prepare(m);
  Object.assign(m, {
    grade: growth.rules.maxGrade, exp: 0, quality: 3, savvy: growth.rules.maxSavvy,
    pots: Array(4).fill(growth.rules.maxPot), potMax: Array(4).fill(growth.rules.maxPot),
    dream: growth.rules.maxDream, spirit: 100, skills: MOUNT_SKILLS.slice(), skillVersion: 1,
  });
  return m;
}

function makeVip(r) {
  // Level, attributes and currency.
  r.level = MAX_LEVEL; r.exp = 0;
  r.free = 10 + 5 * (MAX_LEVEL - 1) - (r.points || []).reduce((a, b) => a + b, 0);
  r.copper = 999_999_999;
  r.wallet = { gold: 99_999_999, locked: 99_999_999 };
  r.zhenqi = { now: 1_000_000, max: 1_000_000 };
// Dàn chỉ số buff cực đỉnh
  r.points = [99999, 99999, 99999, 99999];
  r.atkBonus = 1_000_000;
  r.defBonus = 1_000_000;
  r.critBonus = 300_000;
  r.dodgeBonus = 300_000;
  r.attackSpeedBonus = 30000;

  r.known ||= {};
  for (const s of learnable(r)) r.known[s.id] = { level: MAX_LEVEL, slot: r.known[s.id]?.slot || 0 };

  maxMeridian(r);

  // Gear: worn slots get the VIP set, previous worn items move to the bag; bag gets consumables.
  r.inventory ||= { pages: 1, slots: [], cooldown: 0, originalCatalogVersion: 1 };
  const inv = r.inventory;
  inv.pages = 10;
  const wornGear = vipGear.filter(g => g.position < 21);
  const displaced = inv.slots.filter(it => it.slot < 100);
  inv.slots = inv.slots.filter(it => it.slot >= 100 && !vipGear.some(g => g.id === it.id));
  const free = () => { for (let s = 100; s < 100 + inv.pages * 30; s++) if (!inv.slots.some(it => it.slot === s)) return s; throw Error('bag full'); };
  for (const it of displaced) if (!vipGear.some(g => g.id === it.id)) inv.slots.push({ ...it, slot: free() });
  const maxUpgrade = () => ({
    stars: Array(15).fill(1),
    innate: 10,
    ascend: 5,
    gems: [
      { id: 6101, type: 1, val: 30 },
      { id: 6104, type: 2, val: 25 },
      { id: 6106, type: 3, val: 18 },
      { id: 6105, type: 4, val: 18 },
      { id: 6102, type: 5, val: 200 },
    ],
    opts: [
      { type: 1, val: 500, max: 500 },
      { type: 2, val: 500, max: 500 },
      { type: 3, val: 200, max: 200 },
      { type: 4, val: 200, max: 200 },
      { type: 5, val: 2000, max: 2000 },
    ],
  });
  for (const g of wornGear) inv.slots.push({ slot: g.position, id: g.id, count: 1, ...maxUpgrade() });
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
    const m = growMount({ id: nextId++, horseId, grade: 1 });
    m.gear = mountGear.map(g => ({ ...g }));
    list.push(m);
  }
  r.mounts = { maxSlot: Math.max(growth.rules.maxSlots, list.length), rideId: list[keep.length].id, fightId: 0, nextId, list };

  // Exclusive title, shown on the head (titles.cjs definition 3).
  r.vipTitle = true;
  r.titles = { showAll: true, hidden: [] };
  if (r.combat) { r.combat.hp = 1e9; r.combat.mp = 1e9; } // clamped to the new max on login
  return r;
}

module.exports = { makeVip, maxMeridian, growMount, learnable, grantable, SKILL_GROUPS, VIP_GEAR: vipGear };
