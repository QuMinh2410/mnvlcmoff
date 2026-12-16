// Pack C — Sưu Tầm Đồ Cổ (40 Antique Collection sets converted from official program526 shouji.xml).
// Completing a set awards permanent potential points (r.free += points) + permanent ATK/DEF/HP bonuses.
// Players can either hand in the antique items from their bag (dropped by monsters) or quick-complete with copper.
const DATA = require('../../data/shouji.json');

const BY_ID = new Map(DATA.sets.map((s) => [s.id, s]));

function init(r) {
  r.shouji ||= { completed: {} };
  if (!r.shouji.completed || typeof r.shouji.completed !== 'object') r.shouji.completed = {};
  return r.shouji;
}

function statsFor(r) {
  const st = init(r);
  const tot = { atk: 0, def: 0, hp: 0, points: 0, completedCount: 0 };
  for (const set of DATA.sets) {
    if (!st.completed[String(set.id)]) continue;
    tot.completedCount++;
    tot.atk += set.atk || 0;
    tot.def += set.def || 0;
    tot.hp += set.hp || 0;
    tot.points += set.points || 0;
  }
  return tot;
}

function add(r) {
  const t = statsFor(r);
  return [t.atk, t.def, 0, 0, t.hp, 0, 0];
}

function bagCount(r, itemId) {
  let n = 0;
  for (const it of r.inventory?.slots || []) {
    if (it.slot >= 100 && it.id === itemId) n += it.count || 0;
  }
  return n;
}

function consumeBag(r, itemId, need) {
  let left = need;
  const slots = r.inventory?.slots || [];
  for (const it of slots) {
    if (it.slot < 100 || it.id !== itemId || left <= 0) continue;
    const take = Math.min(it.count, left);
    it.count -= take;
    left -= take;
  }
  if (r.inventory?.slots) r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
}

function hasAllItems(r, set) {
  return set.items.every((it) => bagCount(r, it.id) >= it.need);
}

function doComplete(r, setId, useCopper = false) {
  const st = init(r);
  const set = BY_ID.get(Number(setId));
  if (!set) return { ok: false, error: 'Không tìm thấy bộ sưu tầm này.' };
  const k = String(set.id);
  if (st.completed[k]) return { ok: false, error: `Bạn đã hoàn thành [${set.name}] rồi.` };

  if (hasAllItems(r, set)) {
    for (const it of set.items) consumeBag(r, it.id, it.need);
  } else if (useCopper) {
    const cost = set.quickCopper || 200000;
    if ((r.copper || 0) < cost) {
      return { ok: false, error: `Cần ${cost.toLocaleString('vi-VN')} đồng để mua đủ đồ cổ hoàn thành [${set.name}].` };
    }
    r.copper -= cost;
  } else {
    return { ok: false, error: `Chưa đủ vật phẩm đồ cổ cho [${set.name}]. Bạn có thể dùng nút "Hoàn thành nhanh".` };
  }

  st.completed[k] = Date.now();
  r.free = (r.free || 0) + (set.points || 0);
  return {
    ok: true,
    message: `Hoàn thành [${set.name}]! +${set.points} điểm tiềm năng, +${set.atk} Công, +${set.def} Thủ, +${set.hp} SL!`,
  };
}

function doCompleteAll(r) {
  const st = init(r);
  let count = 0;
  for (const set of DATA.sets) {
    if (st.completed[String(set.id)]) continue;
    const res = doComplete(r, set.id, true);
    if (!res.ok) break;
    count++;
  }
  if (count === 0) return { ok: false, error: 'Không đủ đồng hoặc đã hoàn thành đủ 40 bộ đồ cổ.' };
  return { ok: true, message: `Đã sưu tầm nhanh +${count} bộ đồ cổ thành công!` };
}

function summary(r) {
  const st = init(r);
  const tot = statsFor(r);
  return {
    copper: r.copper || 0,
    totalCount: DATA.sets.length,
    completedCount: tot.completedCount,
    total: tot,
    sets: DATA.sets.map((set) => {
      const done = !!st.completed[String(set.id)];
      return {
        id: set.id,
        name: set.name,
        grade: set.grade,
        points: set.points,
        atk: set.atk,
        def: set.def,
        hp: set.hp,
        quickCopper: set.quickCopper,
        completed: done,
        readyByBag: !done && hasAllItems(r, set),
        items: set.items.map((it) => ({ ...it, have: bagCount(r, it.id) })),
      };
    }),
  };
}

module.exports = function createShouji() {
  return { init, add, summary, doComplete, doCompleteAll, data: DATA };
};
module.exports.init = init;
module.exports.add = add;
module.exports.summary = summary;
module.exports.doComplete = doComplete;
module.exports.doCompleteAll = doCompleteAll;
module.exports.data = DATA;
