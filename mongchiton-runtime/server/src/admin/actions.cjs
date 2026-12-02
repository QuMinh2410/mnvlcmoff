// Admin edits on one character. Each action validates its input, mutates the role in place and
// returns a Vietnamese summary for the panel. `live: true` actions only touch data the client can be
// refreshed with while playing (level, money, bag, worn gear); the others, and any action that sets
// ctx.relogin, need the player to re-login.
// Callers run gameplay.init(role) first, then persist with save() and refresh or kick the client.
const { MAX_LEVEL, requiredExp } = require('../gameplay/progression.cjs');
const growth = require('../gameplay/mount-growth.cjs');
const skills = require('../../data/skills.json');
const mountModels = require('../../data/mount-models.json');
const { itemDefinitions } = require('../gameplay/inventory.cjs');
const { makeVip, maxMeridian, growMount, learnable } = require('./vip.cjs');

const MONEY_MAX = 1e12;
const MAX_PAGES = 10;
const MAX_COUNT = 9999;
const skillById = new Map(skills.map(s => [s.id, s]));
const itemById = new Map(itemDefinitions.map(d => [d.id, d]));

class AdminError extends Error {}

function int(value, min, max, label) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new AdminError(`${label}: cần số nguyên từ ${min.toLocaleString('vi-VN')} đến ${max.toLocaleString('vi-VN')}.`);
  return n;
}
const pointsAllowance = level => 10 + 5 * (level - 1);
const bagEnd = r => 100 + r.inventory.pages * 30;
function freeSlot(r) {
  for (let s = 100; s < bagEnd(r); s++) if (!r.inventory.slots.some(it => it.slot === s)) return s;
  return null;
}
const itemName = id => itemById.get(id)?.name || `#${id}`;

// Level, experience, potential points, money, zhenqi, bag pages, name.
function basic(r, b, ctx) {
  const { roles } = ctx, done = [];
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (!name || name.length > 24 || /[\u0000-\u001f\u007f]/.test(name)) throw new AdminError('Tên: 1–24 ký tự, không chứa ký tự điều khiển.');
    if (name !== r.name) {
      if (roles().some(o => o !== r && o.name.toLowerCase() === name.toLowerCase())) throw new AdminError(`Tên "${name}" đã có nhân vật khác dùng.`);
      r.name = name; done.push(`tên → ${name}`);
      ctx.relogin = true; // the client caches its own name and other players' names
    }
  }
  if (b.level !== undefined) {
    const level = int(b.level, 1, MAX_LEVEL, 'Cấp');
    if (level !== r.level) {
      r.level = level;
      // Potential points follow the level: 10 at level 1, +5 per level. Spent points survive unless the
      // new level cannot pay for them.
      const spent = r.points.reduce((a, n) => a + n, 0), allowance = pointsAllowance(level);
      if (spent > allowance) { r.points = [0, 0, 0, 0]; r.free = allowance; done.push('điểm tiềm năng đã phân bổ được trả lại'); }
      else r.free = allowance - spent;
      done.push(`cấp → ${level}`);
    }
    r.exp = Math.min(r.exp || 0, requiredExp(r.level));
  }
  if (b.exp !== undefined) { r.exp = int(b.exp, 0, requiredExp(r.level), 'EXP'); done.push(`EXP → ${r.exp}`); }
  if (b.free !== undefined) { r.free = int(b.free, 0, 1_000_000, 'Điểm tiềm năng'); done.push(`điểm tiềm năng → ${r.free}`); }
  if (b.copper !== undefined) { r.copper = int(b.copper, 0, MONEY_MAX, 'Đồng'); done.push(`đồng → ${r.copper}`); }
  if (b.gold !== undefined) { r.wallet.gold = int(b.gold, 0, MONEY_MAX, 'TPoint'); done.push(`TPoint → ${r.wallet.gold}`); }
  if (b.locked !== undefined) { r.wallet.locked = int(b.locked, 0, MONEY_MAX, 'TPoint khóa'); done.push(`TPoint khóa → ${r.wallet.locked}`); }
  if (b.zhenqi !== undefined) { r.zhenqi.now = int(b.zhenqi, 0, r.zhenqi.max, 'Chân khí'); done.push(`chân khí → ${r.zhenqi.now}`); }
  if (b.pages !== undefined) {
    const pages = int(b.pages, 1, MAX_PAGES, 'Số trang túi');
    const last = Math.max(99, ...r.inventory.slots.map(it => it.slot));
    if (100 + pages * 30 <= last) throw new AdminError('Không thu nhỏ túi được: còn vật phẩm ở các trang sau.');
    r.inventory.pages = pages; done.push(`túi → ${pages} trang`);
  }
  if (!done.length) throw new AdminError('Không có thay đổi nào.');
  return 'Đã cập nhật: ' + done.join(', ') + '.';
}

function resetPoints(r) {
  r.points = [0, 0, 0, 0];
  r.free = pointsAllowance(r.level);
  return `Đã trả lại toàn bộ điểm tiềm năng (${r.free} điểm).`;
}

// Into the bag (stacking like a purchase), or worn directly for character gear.
function addItem(r, b, { grant }) {
  const d = itemById.get(int(b.itemId, 1, 2 ** 31 - 1, 'Mã vật phẩm'));
  if (!d) throw new AdminError('Không có vật phẩm này trong danh mục.');
  if (b.equip) {
    if (d.kind !== 2 || !(d.position >= 1 && d.position < 21)) throw new AdminError(`${d.name} không phải trang bị nhân vật, không mặc trực tiếp được.`);
    const old = r.inventory.slots.find(it => it.slot === d.position);
    if (old) {
      const slot = freeSlot(r);
      if (slot === null) throw new AdminError('Túi đầy, không còn chỗ cho trang bị đang mặc.');
      old.slot = slot;
    }
    r.inventory.slots.push({ slot: d.position, id: d.id, count: 1 });
    return `Đã mặc ${d.name}${old ? `; ${itemName(old.id)} chuyển vào túi` : ''}.`;
  }
  const count = int(b.count ?? 1, 1, MAX_COUNT, 'Số lượng');
  if (!grant(r, d.id, count)) throw new AdminError('Túi đồ không đủ chỗ.');
  return `Đã thêm ${count} × ${d.name} vào túi.`;
}

// Remove a bag or worn item, or only `count` of a stack.
function removeItem(r, b) {
  const slot = int(b.slot, 0, 10_000, 'Ô');
  const it = r.inventory.slots.find(v => v.slot === slot);
  if (!it) throw new AdminError('Ô này đang trống.');
  const count = b.count === undefined ? it.count : int(b.count, 1, it.count, 'Số lượng');
  it.count -= count;
  if (it.count <= 0) r.inventory.slots = r.inventory.slots.filter(v => v !== it);
  return `Đã xóa ${count} × ${itemName(it.id)}.`;
}

// All learnable skills at one level, one skill's level, or forget one skill (level 0).
function setSkills(r, b) {
  if (b.skillId === undefined) {
    const level = int(b.level ?? MAX_LEVEL, 1, MAX_LEVEL, 'Cấp kỹ năng'), list = learnable(r);
    for (const s of list) r.known[s.id] = { level, slot: r.known[s.id]?.slot || 0 };
    return `Đã học ${list.length} kỹ năng của phái ở cấp ${level}.`;
  }
  const s = skillById.get(int(b.skillId, 1, 2 ** 31 - 1, 'Mã kỹ năng'));
  if (!s || !learnable(r).includes(s)) throw new AdminError('Kỹ năng này không thuộc phái của nhân vật.');
  const level = int(b.level, 0, MAX_LEVEL, 'Cấp kỹ năng');
  if (level === 0) { delete r.known[s.id]; return `Đã xóa kỹ năng ${s.name}.`; }
  r.known[s.id] = { level, slot: r.known[s.id]?.slot || 0 };
  return `${s.name} → cấp ${level}.`;
}

function meridian(r) { maxMeridian(r); return 'Đã mở toàn bộ kinh mạch và Khí Hải.'; }

function addMount(r, b) {
  const horseId = int(b.horseId, 1, 2 ** 31 - 1, 'Mã thú cưỡi');
  if (!mountModels[horseId]) throw new AdminError('Không có thú cưỡi này.');
  const s = r.mounts;
  if (s.list.length >= s.maxSlot) throw new AdminError(`Chuồng thú đã đầy (${s.maxSlot} con).`);
  const id = Math.max(s.nextId || 1, ...s.list.map(m => m.id + 1));
  const mount = { id, horseId, grade: 1, gear: [] };
  growth.prepare(mount);
  if (b.max) growMount(mount);
  s.list.push(mount); s.nextId = id + 1;
  return `Đã thêm thú cưỡi ${mountModels[horseId][0]}${b.max ? ' (tối đa)' : ''}.`;
}

function removeMount(r, b) {
  const s = r.mounts, m = s.list.find(v => v.id === int(b.mountId, 1, 2 ** 31 - 1, 'Mã thú'));
  if (!m) throw new AdminError('Không tìm thấy thú cưỡi này.');
  const gear = m.gear || [];
  for (const it of gear) {
    const slot = freeSlot(r);
    if (slot === null) throw new AdminError('Túi đầy, không trả được trang bị của thú về túi.');
    r.inventory.slots.push({ ...it, slot });
  }
  s.list = s.list.filter(v => v !== m);
  if (s.rideId === m.id) s.rideId = 0;
  if (s.fightId === m.id) s.fightId = 0;
  return `Đã xóa thú cưỡi ${mountModels[m.horseId]?.[0] || m.horseId}${gear.length ? `; ${gear.length} trang bị thú về túi` : ''}.`;
}

function vip(r) { makeVip(r); return 'Đã trao gói VIP: cấp tối đa, kỹ năng, kinh mạch, trang bị VIP, 5 thú cưỡi, danh hiệu và tiền.'; }

function title(r, b) {
  r.vipTitle = b.vip === true;
  return r.vipTitle ? 'Đã trao danh hiệu Võ Lâm Chí Tôn.' : 'Đã gỡ danh hiệu Võ Lâm Chí Tôn.';
}

const ACTIONS = {
  basic: { run: basic, live: true },
  'points-reset': { run: resetPoints, live: true },
  'item-add': { run: addItem, live: true },
  'item-remove': { run: removeItem, live: true },
  skills: { run: setSkills, live: false },
  meridian: { run: meridian, live: false },
  'mount-add': { run: addMount, live: false },
  'mount-remove': { run: removeMount, live: false },
  vip: { run: vip, live: false },
  title: { run: title, live: true },
};

module.exports = { ACTIONS, AdminError, int, MONEY_MAX, MAX_COUNT };
