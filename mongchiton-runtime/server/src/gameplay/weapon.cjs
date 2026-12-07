// Binh khí: Ám khí (780), Cung + tên (784), Ống Tiêu (788).
// Opcodes come from the store methods in main.js; body layouts from the reader functions in
// chunk-X7RXBXQZ (xe/be/ve/Te/ke/ye/Oe/Be/Ae/Se/Ie/_e/Nt/Et), build 7c1bebf98598.
// Balance rows are read from resolved-data/client-data/weapon.json, never invented.
// See docs/PROTOCOL-BINH-KHI.md for the recovered wire format and the local-formula notes.
const table = require('../../../resolved-data/client-data/weapon.json');
const props = table.props;
const HIDDEN = new Map(table.hidden.map((row) => [row.id, row]));
const BOW = new Map(table.bow.map((row) => [row.id, row]));
const XIAO = new Map(table.dongxiao.map((row) => [row.id, row]));
const ARROWS = new Map(table.arrows.map((row) => [row.id, row]));
const BOW_SKILLS = new Map(table.bowSkills.map((row) => [row.id, row]));

// Object.freeze({hiddenStone:0x2391,advanced:0x2452,godTendon:0x24b1,xiaoStone:0x23b5}) in chunk-X7RXBXQZ.
const ITEM = Object.freeze({ hiddenStone: 9105, advanced: 9298, godTendon: 9393, xiaoStone: 9141 });
// se = {anqi:0xe,bow:0x3c} in chunk-X7RXBXQZ; the flute reads props.xiaoLevel (68).
const NEED_LEVEL = Object.freeze({ hidden: 14, bow: 60, xiao: props.xiaoLevel || 68 });
// jt/Tn = 7 in the client: below step 7 "Nguyên liệu cao cấp" substitutes for the upgrade material.
const BOW_PURE_STEP = 7;
// The client's auto-upgrade loop re-sends every 300 ms, so the throttle has to stay under that.
const ACTION_MS = 200;
// Item ids packet 794 reports counts for, so the panel can grey out costs it cannot pay.
const BAG_IDS = [
  ...new Set([
    1201, 1227, 9104, 9105, 9107, 9141, 9142, 9298, 9393, 9654,
    ...table.hidden.map((row) => row.upGoodsId),
    ...table.bow.map((row) => row.goodsId),
    ...table.dongxiao.map((row) => row.goodsId),
    ...table.arrows.map((row) => row.id),
    ...table.bowSkills.map((row) => row.id),
  ]),
].filter((id) => id > 0);

const GRADE_MAX_ID = new Map();
for (const row of table.hidden) {
  GRADE_MAX_ID.set(row.grade, Math.max(GRADE_MAX_ID.get(row.grade) || 0, row.id));
}
const hiddenLevelMax = (row) => (row ? GRADE_MAX_ID.get(row.grade) || row.id : 0);

function normalizeHidden(s) {
  let row = HIDDEN.get(s.hidden.id);
  while (row && s.hidden.progress >= row.mastery && row.id < hiddenLevelMax(row) && HIDDEN.has(row.id + 1)) {
    s.hidden.id = row.id + 1;
    s.hidden.progress -= row.mastery;
    row = HIDDEN.get(s.hidden.id);
  }
  if (row && s.hidden.progress > row.mastery) s.hidden.progress = row.mastery;
}

function init(r) {
  r.weapon ||= {};
  const s = r.weapon;
  // Ám khí comes with level 14, the first bow with level 60 (both quest rewards in the original, see
  // unlock), the flute from its own items: id 0 means "not owned".
  s.hidden ||= { id: 0, progress: 0, luck: 0, use: false, attr: false, unsealed: false };
  s.bow ||= { id: 0, use: false, visible: true, lucky: 0, books: [], slots: [] };
  s.xiao ||= { id: 0, progress: 0, luck: 0, use: false, visible: true };
  for (const part of [s.hidden, s.bow, s.xiao]) part.nextActionAt ??= 0;
  s.hidden.progress ||= 0;
  s.hidden.luck ||= 0;
  s.xiao.progress ||= 0;
  s.xiao.luck ||= 0;
  s.bow.lucky ||= 0;
  s.bow.books = (s.bow.books || []).filter((id) => BOW_SKILLS.has(id));
  s.bow.slots = (s.bow.slots || []).slice(0, 2).map((slot) => ({
    item: ARROWS.has(slot?.item) ? slot.item : 0,
    count: ARROWS.has(slot?.item) ? Math.max(0, slot.count | 0) : 0,
  }));
  while (s.bow.slots.length < 2) s.bow.slots.push({ item: 0, count: 0 });
  if (!HIDDEN.has(s.hidden.id)) s.hidden.id = 0;
  if (!BOW.has(s.bow.id)) s.bow.id = 0;
  if (!XIAO.has(s.xiao.id)) s.xiao.id = 0;
  normalizeHidden(s);
  return s;
}

function itemName(id) {
  return (
    require('./inventory.cjs').itemDefinitions.find((d) => d.id === id)?.name ||
    table.items.find((it) => it.id === id)?.name ||
    'nguyên liệu'
  );
}

// Follows mount-growth.pay: bag slots only (slot >= 100), all-or-nothing, empty stacks compacted.
// `needs` entries are [acceptedItemIds, count]; the client counts the upgrade material plus
// "Nguyên liệu cao cấp" together, so each need can be met from more than one id.
function pay(r, copper, zhenqi, needs) {
  if ((r.copper || 0) < copper) return 'Không đủ đồng.';
  if (zhenqi > 0 && r.zhenqi && r.zhenqi.now < zhenqi) return 'Không đủ chân khí.';
  const bag = r.inventory?.slots || [];
  const have = (id) =>
    bag.filter((it) => it.slot >= 100 && it.id === id).reduce((n, it) => n + it.count, 0);
  for (const [ids, count] of needs)
    if (ids.reduce((n, id) => n + have(id), 0) < count)
      return 'Không đủ ' + itemName(ids[0]) + '.';
  r.copper -= copper;
  if (zhenqi > 0 && r.zhenqi) r.zhenqi.now -= zhenqi;
  for (const [ids, count] of needs) {
    let left = count;
    for (const id of ids)
      for (const it of bag)
        if (left > 0 && it.slot >= 100 && it.id === id) {
          const used = Math.min(left, it.count);
          it.count -= used;
          left -= used;
        }
  }
  if (r.inventory) r.inventory.slots = bag.filter((it) => it.count > 0);
  return null;
}

function bagCount(r, id) {
  return (r.inventory?.slots || [])
    .filter((it) => it.slot >= 100 && it.id === id)
    .reduce((n, it) => n + it.count, 0);
}

// Luck model. The captured rows give the numbers but not the formula, so this is a local reading
// of them, documented in docs/PROTOCOL-BINH-KHI.md:
//   luck is a straight bonus to the per-ten-thousand success rate, grows on every failed attempt
//   and is kept until the upgrade lands (the panel says "Nâng cấp thất bại sẽ tăng điểm may mắn"
//   and keeps the value when it closes).
//   Ám khí   rate upRate    gain upMinCnt   cap upMaxCnt * 5  (the cap is the client's luck-bar max)
//   Cung     rate rate      gain upMin      cap upMax
//   Ống Tiêu rate realRate  gain minLucky   cap maxLucky      (successRate * 100 is only displayed)
const luckRules = {
  hidden: (row) => ({ rate: row.upRate, gain: row.upMinCnt, cap: row.upMaxCnt * 5 }),
  bow: (row) => ({ rate: row.rate, gain: row.upMin, cap: row.upMax }),
  xiao: (row) => ({ rate: row.realRate, gain: row.minLucky, cap: row.maxLucky }),
};
const chanceOf = (rule, luck) => Math.min(10000, rule.rate + Math.min(luck, rule.cap));
const nextLuck = (rule, luck) => Math.min(rule.cap, luck + Math.max(1, rule.gain));

const hiddenRow = (s) => HIDDEN.get(s.hidden.id) || null;
const bowRow = (s) => BOW.get(s.bow.id) || null;
const xiaoRow = (s) => XIAO.get(s.xiao.id) || null;
const hiddenFull = (s) => {
  const row = hiddenRow(s);
  return !!row && row.id === hiddenLevelMax(row) && s.hidden.progress >= row.mastery;
};
const hiddenNext = (s) => {
  const row = hiddenRow(s);
  if (!row || row.upRate <= 0) return null;
  const nextId = hiddenLevelMax(row) + 1;
  return HIDDEN.get(nextId) || null;
};
function hiddenPointsToGradeCap(s) {
  const row = hiddenRow(s);
  if (!row) return 0;
  const maxId = hiddenLevelMax(row);
  let total = Math.max(0, row.mastery - s.hidden.progress);
  for (let id = row.id + 1; id <= maxId; id++) {
    total += HIDDEN.get(id)?.mastery || 0;
  }
  return total;
}
function advanceHiddenProgress(s, points) {
  let left = points;
  while (left > 0) {
    const row = hiddenRow(s);
    if (!row) break;
    const maxId = hiddenLevelMax(row);
    const space = Math.max(0, row.mastery - s.hidden.progress);
    if (left < space) {
      s.hidden.progress += left;
      left = 0;
    } else {
      left -= space;
      if (row.id < maxId && HIDDEN.has(row.id + 1)) {
        s.hidden.id = row.id + 1;
        s.hidden.progress = 0;
      } else {
        s.hidden.progress = row.mastery;
        left = 0;
      }
    }
  }
}
const xiaoFull = (s) => {
  const row = xiaoRow(s);
  return !!row && s.xiao.progress >= row.mastery;
};
const xiaoNext = (s) => {
  const row = xiaoRow(s);
  return row && row.realRate > 0 ? XIAO.get(row.id + 1) || null : null;
};
const bowNext = (s) => {
  const row = bowRow(s);
  return row && row.rate > 0 ? BOW.get(row.id + 1) || null : null;
};

// Display-only figure for the inspect packet, derived from the two captured props
// (hiddenAttack 8888 is the table's reference attack, coef is per ten-thousand of it).
const hiddenAtk = (row) => (row ? Math.floor((props.hiddenAttack * row.coef) / 10000) : 0);

function bonuses(r) {
  const s = init(r);
  const out = { atk: 0, def: 0, hp: 0, mp: 0, sp: 0, crit: 0, attackSpeed: 0, atkScale: 0, defScale: 0 };
  const bow = bowRow(s);
  if (s.bow.use && bow) {
    out.atk += bow.atk;
    out.def += bow.def;
    out.hp += bow.hp;
    out.crit += bow.crit;
    out.attackSpeed += bow.atkSpeed;
    out.atkScale += bow.atkScale;
    out.defScale += bow.defScale;
  }
  const xiao = xiaoRow(s);
  if (s.xiao.use && xiao) {
    out.atk += xiao.atk;
    out.def += xiao.def;
    out.hp += xiao.hp;
    out.mp += xiao.mp;
    out.sp += xiao.sp;
  }
  return out;
}

module.exports = function createWeapon({
  send,
  save,
  onChange = () => {},
  inventory,
  world,
  roleById,
  random = Math.random,
  now = Date.now,
}) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));

  function features(ws) {
    send(ws, 795, (w) => w.u8(1).u8(1).u8(1));
  }
  function bag(ws) {
    send(ws, 794, (w) => {
      w.u8(BAG_IDS.length);
      for (const id of BAG_IDS) w.i32(id).i32(bagCount(ws.role, id));
    });
  }
  // The original handed the first ám khí out through a Trưởng Lão quest ("Nhiệm vụ ở [Trưởng Lão]
  // nhận được", hidden[].method) and the first bow through the cấp-60 side quest (the panel's own
  // bowTip). This server has one captured quest, so both are granted at the captured level gate
  // instead. It has to happen before the panel opens: the client refuses the Binh khí tab while
  // S781 says "not owned" and only sends the request op once a tab is already open, so a grant on
  // request alone could never be reached (docs/FEATURE-UNLOCKS.md). Returns true when it granted.
  function unlock(r) {
    const s = init(r),
      level = r.level || 1;
    let granted = false;
    if (!s.hidden.id && level >= NEED_LEVEL.hidden) granted = grant(r, 'hidden', 1) || granted;
    if (!s.bow.id && level >= NEED_LEVEL.bow) granted = grant(r, 'bow', 1) || granted;
    if (granted) save();
    return granted;
  }
  function hiddenState(ws) {
    const s = init(ws.role),
      row = hiddenRow(s);
    send(ws, 781, (w) =>
      w
        .u8(row ? 1 : 0)
        .i32(s.hidden.id)
        .i32(s.hidden.progress)
        // level is the current sub-level id (1..28) and levelMax is the grade cap (4, 8, ..., 28);
        // the client enables the "Nâng cấp" button only when level === levelMax, progress === mastery
        // and level < hidden.length (28).
        .i32(row ? row.id : 0)
        .i32(hiddenLevelMax(row))
        .i32(s.hidden.luck)
        .u8(s.hidden.use ? 1 : 0)
        .u8(s.hidden.attr ? 1 : 0)
        .u8(s.hidden.unsealed ? 1 : 0)
        .u8(0) // nowKf: no khí công state for ám khí on this server
        .i32(row ? row.skillId : 0)
        .u8(hiddenFull(s) && hiddenNext(s) ? 1 : 0),
    );
  }
  function hiddenResult(ws, op, status, next = 0, value = 0) {
    send(ws, 782, (w) => w.u8(op).u8(status).u8(next).i32(value));
  }
  function bowState(ws) {
    const s = init(ws.role);
    send(ws, 785, (w) => {
      w.i32(s.bow.id)
        .u8(s.bow.use ? 1 : 0)
        .u8(s.bow.visible ? 1 : 0)
        .i32(s.bow.lucky)
        .u8(s.bow.books.length);
      for (const id of s.bow.books) w.i32(id);
      for (const slot of s.bow.slots) w.i32(slot.item).i32(slot.count);
    });
  }
  function bowResult(ws, op, status, value = 0) {
    send(ws, 786, (w) => w.u8(op).u8(status).i32(value));
  }
  function xiaoState(ws) {
    const s = init(ws.role),
      row = xiaoRow(s);
    send(ws, 789, (w) =>
      w
        .u8(s.xiao.id)
        .i32(s.xiao.progress)
        .i32(s.xiao.luck)
        .u8(s.xiao.use ? 1 : 0)
        .u8(s.xiao.visible ? 1 : 0)
        // 0 none, 1 đang tu luyện, 2 độ luyện đã đầy (the panel only opens the upgrade window on 2)
        .u8(!row ? 0 : xiaoFull(s) ? 2 : 1)
        .u8(xiaoNext(s) ? 2 : 0),
    );
  }
  function xiaoResult(ws, op, status, value = 0) {
    send(ws, 790, (w) => w.u8(op).u8(status).i32(value));
  }
  function hiddenView(ws, role) {
    const s = init(role),
      row = hiddenRow(s);
    send(ws, 783, (w) =>
      w
        .u32(role.id)
        .str(role.name || '')
        .i32(s.hidden.id)
        .i32(s.hidden.progress)
        .i32(row ? row.id : 0)
        .i32(hiddenLevelMax(row))
        .u8(s.hidden.use ? 1 : 0)
        .u8(s.hidden.attr ? 1 : 0)
        .u8(s.hidden.unsealed ? 1 : 0)
        .i32(hiddenAtk(row)),
    );
  }
  function bowView(ws, role) {
    const s = init(role);
    send(ws, 787, (w) => {
      w.u32(role.id)
        .str(role.name || '')
        .i32(s.bow.id)
        .u8(s.bow.use ? 1 : 0)
        .u8(s.bow.books.length);
      for (const id of s.bow.books) w.i32(id);
      for (const slot of s.bow.slots) w.i32(slot.item).i32(slot.count);
    });
  }
  function xiaoView(ws, role) {
    const s = init(role);
    send(ws, 791, (w) =>
      w
        .u32(role.id)
        .str(role.name || '')
        .u8(s.xiao.id)
        .i32(s.xiao.progress)
        .u8(s.xiao.use ? 1 : 0),
    );
  }

  function changed(ws) {
    save();
    bag(ws);
    inventory?.snapshot(ws);
    onChange(ws);
  }
  function throttled(part) {
    if (now() < part.nextActionAt) return true;
    part.nextActionAt = now() + ACTION_MS;
    return false;
  }
  function levelOk(ws, kind) {
    return (ws.role.level || 1) >= NEED_LEVEL[kind];
  }
  const tooLow = (kind) =>
    'Cần đạt cấp ' + NEED_LEVEL[kind] + ' mới dùng được tính năng này.';

  // --- Ám khí ------------------------------------------------------------------- 780
  function hidden(ws, b) {
    const s = init(ws.role),
      op = b[0];
    if (op === 1) {
      unlock(ws.role);
      bag(ws);
      hiddenState(ws);
      return true;
    }
    if (op === 7) {
      if (b.length !== 5) throw Error('weapon hidden view length');
      const role = roleById?.(b.readInt32BE(1));
      if (role) hiddenView(ws, role);
      return true;
    }
    if (op === 100) {
      notice(ws, 'Lệnh cấp phát ám khí của GM đã bị tắt trên bản local.');
      hiddenResult(ws, op, 2);
      return true;
    }
    const refuse = (text) => {
      notice(ws, text);
      hiddenResult(ws, op, 2);
      hiddenState(ws);
      return true;
    };
    if (!levelOk(ws, 'hidden')) return refuse(tooLow('hidden'));
    if (op === 2) {
      if (b.length !== 2) throw Error('weapon hidden use length');
      if (!hiddenRow(s)) return refuse('Chưa có ám khí để sử dụng.');
      s.hidden.use = b[1] === 1;
      hiddenResult(ws, op, 1, 0, s.hidden.use ? 1 : 0);
      hiddenState(ws);
      changed(ws);
      return true;
    }
    if (op === 5) {
      s.hidden.attr = !s.hidden.attr;
      hiddenResult(ws, op, 1, 0, s.hidden.attr ? 1 : 0);
      hiddenState(ws);
      changed(ws);
      return true;
    }
    if (op === 6) {
      if (!hiddenRow(s)) return refuse('Chưa có ám khí để mở phong ấn.');
      if (s.hidden.unsealed) return refuse('Ám khí đã được mở phong ấn.');
      const err = pay(ws.role, 0, 0, [[[9654], 1]]);
      if (err) return refuse(err);
      s.hidden.unsealed = true;
      hiddenResult(ws, op, 1);
      hiddenState(ws);
      changed(ws);
      return true;
    }
    if (op === 3) {
      if (b.length !== 2) throw Error('weapon hidden train length');
      const row = hiddenRow(s);
      if (!row) return refuse('Chưa có ám khí để tu luyện.');
      const pointsLeft = hiddenPointsToGradeCap(s);
      if (pointsLeft <= 0) return refuse('Độ luyện ám khí đã đầy.');
      if (throttled(s.hidden)) return true;
      // The panel's "tu luyện" button sends 1 and its "dùng hết" button sends 2, so the byte is a
      // mode rather than a plain count; anything above 2 is still treated as a literal count.
      const stock = bagCount(ws.role, ITEM.hiddenStone);
      const want = b[1] === 2 ? stock : Math.max(1, b[1]);
      const need = Math.ceil(pointsLeft / props.xiaoStonePoints);
      const count = Math.min(want, need);
      if (count < 1) return refuse('Không đủ ' + itemName(ITEM.hiddenStone) + '.');
      const err = pay(ws.role, 0, 0, [[[ITEM.hiddenStone], count]]);
      if (err) return refuse(err);
      advanceHiddenProgress(s, count * props.xiaoStonePoints);
      hiddenResult(ws, op, 1, 0, s.hidden.progress);
      hiddenState(ws);
      changed(ws);
      return true;
    }
    if (op !== 4) return refuse('Thao tác ám khí không hợp lệ.');
    if (b.length !== 2) throw Error('weapon hidden upgrade length');
    const row = hiddenRow(s),
      next = hiddenNext(s);
    if (!row) return refuse('Chưa có ám khí để nâng cấp.');
    if (!next) return refuse('Ám khí đã đạt bậc cao nhất.');
    if (!hiddenFull(s)) return refuse('Độ luyện chưa đầy, chưa thể nâng cấp.');
    if (throttled(s.hidden)) return true;
    const err = pay(ws.role, row.upCopper, row.upZhenqi, [
      [[row.upGoodsId, ITEM.advanced], row.upGoodsCount],
    ]);
    if (err) return refuse(err);
    const rule = luckRules.hidden(row);
    if (random() * 10000 < chanceOf(rule, s.hidden.luck)) {
      s.hidden.id = next.id;
      s.hidden.progress = 0;
      s.hidden.luck = 0;
      hiddenResult(ws, op, 1, 0, next.id);
      notice(ws, 'Nâng cấp ám khí thành công: ' + next.name + '.');
    } else {
      s.hidden.luck = nextLuck(rule, s.hidden.luck);
      // next = 2 tells the panel's auto-upgrade it may try again.
      hiddenResult(ws, op, 0, 2, s.hidden.luck);
    }
    hiddenState(ws);
    changed(ws);
    return true;
  }

  // --- Cung + tên --------------------------------------------------------------- 784
  function bow(ws, b) {
    const s = init(ws.role),
      op = b[0];
    if (op === 1) {
      bag(ws);
      bowState(ws);
      return true;
    }
    if (op === 7) {
      if (b.length !== 5) throw Error('weapon bow view length');
      const role = roleById?.(b.readInt32BE(1));
      if (role) bowView(ws, role);
      return true;
    }
    if (op === 100) {
      notice(ws, 'Lệnh cấp phát cung của GM đã bị tắt trên bản local.');
      bowResult(ws, op, 2);
      return true;
    }
    const refuse = (text) => {
      notice(ws, text);
      bowResult(ws, op, 2);
      bowState(ws);
      return true;
    };
    if (!levelOk(ws, 'bow')) return refuse(tooLow('bow'));
    const row = bowRow(s);
    if (op === 3) {
      if (b.length !== 2) throw Error('weapon bow use length');
      if (!row) return refuse('Chưa có cung để sử dụng.');
      s.bow.use = b[1] === 1;
      s.bow.visible = s.bow.use;
      bowResult(ws, op, 1, s.bow.use ? 1 : 0);
      bowState(ws);
      changed(ws);
      return true;
    }
    if (op === 4) {
      if (b.length !== 6) throw Error('weapon bow install length');
      const slot = b[1],
        arrow = b.readInt32BE(2);
      if (!row) return refuse('Chưa có cung để lắp tiễn.');
      if (slot !== 1 && slot !== 2) return refuse('Ô tiễn không hợp lệ.');
      if (!ARROWS.has(arrow)) return refuse('Vật phẩm này không phải mũi tên.');
      const target = s.bow.slots[slot - 1];
      if (target.count > 0) return refuse('Hãy tháo tiễn trong ô này trước.');
      if (s.bow.slots.some((it) => it.item === arrow && it.count > 0))
        return refuse('Loại tiễn này đã được lắp.');
      if (throttled(s.bow)) return true;
      const count = bagCount(ws.role, arrow);
      if (count < 1) return refuse('Không có ' + itemName(arrow) + ' trong hành trang.');
      const err = pay(ws.role, 0, 0, [[[arrow], count]]);
      if (err) return refuse(err);
      target.item = arrow;
      target.count = count;
      bowResult(ws, op, 1, arrow);
      bowState(ws);
      changed(ws);
      return true;
    }
    if (op === 5) {
      if (b.length !== 2) throw Error('weapon bow uninstall length');
      const slot = b[1];
      if (slot !== 1 && slot !== 2) return refuse('Ô tiễn không hợp lệ.');
      const target = s.bow.slots[slot - 1];
      if (target.count < 1) return refuse('Ô tiễn đang trống.');
      if (throttled(s.bow)) return true;
      if (inventory && !inventory.grant(ws.role, target.item, target.count))
        return refuse('Túi đã đầy, không thể tháo tiễn.');
      const given = target.item;
      target.item = 0;
      target.count = 0;
      bowResult(ws, op, 1, given);
      bowState(ws);
      changed(ws);
      return true;
    }
    if (op === 6) {
      if (b.length !== 5) throw Error('weapon bow learn length');
      // The panel sends the bí kíp's item id; the captured table has no book item ids, so the
      // local server uses the skill id for both (noted in docs/PROTOCOL-BINH-KHI.md).
      const skill = BOW_SKILLS.get(b.readInt32BE(1));
      if (!row) return refuse('Chưa có cung để học tiễn thuật.');
      if (!skill) return refuse('Tiễn thuật không hợp lệ.');
      if (s.bow.books.includes(skill.id)) return refuse('Đã học tiễn thuật này.');
      if (s.bow.books.length >= row.maxSkill)
        return refuse('Cung hiện tại chỉ học được ' + row.maxSkill + ' tiễn thuật.');
      if (throttled(s.bow)) return true;
      const err = pay(ws.role, 0, 0, [[[skill.id], 1]]);
      if (err) return refuse('Thiếu ' + skill.bookName + '.');
      s.bow.books.push(skill.id);
      bowResult(ws, op, 1, skill.id);
      bowState(ws);
      changed(ws);
      notice(ws, 'Đã học ' + skill.name + '.');
      return true;
    }
    if (op !== 2) return refuse('Thao tác cung không hợp lệ.');
    if (b.length !== 2) throw Error('weapon bow upgrade length');
    const next = bowNext(s);
    if (!row) return refuse('Chưa có cung để nâng cấp.');
    if (!next) return refuse('Cung đã đạt bậc cao nhất.');
    if (throttled(s.bow)) return true;
    // lucky 0 is the plain upgrade; the panel's "dùng Thần" button sends 2, which spends
    // Long Thú Cân (Thần) instead. The table carries no cost for it, so 1 piece for a
    // guaranteed step is this server's own balance.
    if (b[1] === 2) {
      const err = pay(ws.role, row.copper, 0, [[[ITEM.godTendon], 1]]);
      if (err) return refuse(err);
      s.bow.id = next.id;
      s.bow.lucky = 0;
      bowResult(ws, op, 1, next.id);
      notice(ws, 'Cung đã tiến bậc: ' + next.name + '.');
      bowState(ws);
      changed(ws);
      return true;
    }
    const pure = row.id >= BOW_PURE_STEP;
    const err = pay(ws.role, row.copper, 0, [
      [pure ? [row.goodsId] : [row.goodsId, ITEM.advanced], row.goodsCount],
    ]);
    if (err) return refuse(err);
    const rule = luckRules.bow(row);
    if (random() * 10000 < chanceOf(rule, s.bow.lucky)) {
      s.bow.id = next.id;
      s.bow.lucky = 0;
      bowResult(ws, op, 1, next.id);
      notice(ws, 'Cung đã tiến bậc: ' + next.name + '.');
    } else {
      s.bow.lucky = nextLuck(rule, s.bow.lucky);
      bowResult(ws, op, 0, s.bow.lucky);
    }
    bowState(ws);
    changed(ws);
    return true;
  }

  // --- Ống Tiêu ----------------------------------------------------------------- 788
  function xiao(ws, b) {
    const s = init(ws.role),
      op = b[0];
    if (op === 1) {
      bag(ws);
      xiaoState(ws);
      return true;
    }
    if (op === 6) {
      if (b.length !== 5) throw Error('weapon xiao view length');
      const role = roleById?.(b.readInt32BE(1));
      if (role) xiaoView(ws, role);
      return true;
    }
    if (op === 100) {
      notice(ws, 'Lệnh cấp phát ống tiêu của GM đã bị tắt trên bản local.');
      xiaoResult(ws, op, 2);
      return true;
    }
    const refuse = (text) => {
      notice(ws, text);
      xiaoResult(ws, op, 2);
      xiaoState(ws);
      return true;
    };
    if (!levelOk(ws, 'xiao')) return refuse(tooLow('xiao'));
    const row = xiaoRow(s);
    if (op === 4 || op === 5) {
      if (b.length !== 2) throw Error('weapon xiao use length');
      if (!row) return refuse('Chưa có ống tiêu để sử dụng.');
      if (op === 4) {
        s.xiao.use = b[1] === 1;
        if (!s.xiao.use) s.xiao.visible = false;
      } else s.xiao.visible = b[1] === 1 && s.xiao.use;
      xiaoResult(ws, op, 1, (op === 4 ? s.xiao.use : s.xiao.visible) ? 1 : 0);
      xiaoState(ws);
      changed(ws);
      return true;
    }
    if (op === 2) {
      if (b.length !== 5) throw Error('weapon xiao train length');
      if (!row) return refuse('Chưa có ống tiêu để tu luyện.');
      if (s.xiao.progress >= row.mastery) return refuse('Độ luyện ống tiêu đã đầy.');
      if (throttled(s.xiao)) return true;
      const want = Math.max(1, b.readInt32BE(1));
      const need = Math.ceil((row.mastery - s.xiao.progress) / props.xiaoStonePoints);
      const count = Math.min(want, need);
      const err = pay(ws.role, 0, 0, [[[ITEM.xiaoStone], count]]);
      if (err) return refuse(err);
      s.xiao.progress = Math.min(
        row.mastery,
        s.xiao.progress + count * props.xiaoStonePoints,
      );
      xiaoResult(ws, op, 1, s.xiao.progress);
      xiaoState(ws);
      changed(ws);
      return true;
    }
    if (op !== 3) return refuse('Thao tác ống tiêu không hợp lệ.');
    if (b.length !== 2) throw Error('weapon xiao upgrade length');
    const next = xiaoNext(s);
    if (!row) return refuse('Chưa có ống tiêu để nâng đoạn.');
    if (!next) return refuse('Ống tiêu đã đạt đoạn cao nhất.');
    if (!xiaoFull(s)) return refuse('Độ luyện chưa đầy, chưa thể nâng đoạn.');
    if (throttled(s.xiao)) return true;
    const err = pay(ws.role, row.copper, 0, [
      [[row.goodsId, ITEM.advanced], row.goodsCount],
    ]);
    if (err) return refuse(err);
    const rule = luckRules.xiao(row);
    if (random() * 10000 < chanceOf(rule, s.xiao.luck)) {
      s.xiao.id = next.id;
      s.xiao.progress = 0;
      s.xiao.luck = 0;
      xiaoResult(ws, op, 1, next.id);
      notice(ws, 'Ống tiêu đã nâng đoạn: ' + next.name + '.');
    } else {
      s.xiao.luck = nextLuck(rule, s.xiao.luck);
      xiaoResult(ws, op, 0, s.xiao.luck);
    }
    xiaoState(ws);
    changed(ws);
    return true;
  }

  // --- combat hooks -------------------------------------------------------------
  const observers = (ws) => (ws.entity && world ? world.observers(ws.entity) : []);
  // Local damage formula. The captured table only carries props.hiddenTriggerCount (1000, the
  // trigger chance per ten-thousand), props.hiddenAttack (8888, the reference attack the coef
  // column is calibrated against) and the per-row coef/attackTargets/attackDis. The curve below
  // is this server's own balance, like the EXP and coin formulas, not original data.
  function fire(ws, attack, targetIds = []) {
    const s = init(ws.role),
      row = hiddenRow(s);
    if (!row || !s.hidden.use || !targetIds.length) return null;
    if (now() < (s.hidden.nextFireAt || 0)) return null;
    if (random() * 10000 >= props.hiddenTriggerCount) return null;
    s.hidden.nextFireAt = now() + row.coolMs;
    const targets = targetIds.slice(0, row.attackTargets);
    const damage = Math.max(1, Math.floor((attack * row.coef) / 1000));
    const packet = (w) => {
      w.i32(row.id).u32(ws.role.id).u8(targets.length);
      for (const id of targets) w.u32(id);
    };
    send(ws, 792, packet);
    for (const peer of observers(ws)) send(peer, 792, packet);
    if (hiddenPointsToGradeCap(s) > 0) {
      advanceHiddenProgress(s, 1);
      hiddenState(ws);
    }
    return { level: row.id, damage, targets, range: row.attackDis, buffs: row.buffs };
  }
  // S793: kind 3 targets an entity, anything else a ground point.
  function bowFire(ws, { kind = 3, skill = 0, x = 0, y = 0, target = 0 } = {}) {
    const s = init(ws.role);
    if (!bowRow(s) || !s.bow.use) return false;
    const packet = (w) => {
      w.u8(kind).i32(skill).u32(ws.role.id);
      if (kind === 3) w.u32(target);
      else w.i16(x).i16(y);
    };
    send(ws, 793, packet);
    for (const peer of observers(ws)) send(peer, 793, packet);
    return true;
  }

  function grant(r, kind, id) {
    const s = init(r);
    const rows = { hidden: HIDDEN, bow: BOW, xiao: XIAO }[kind];
    if (!rows || !rows.has(id)) return false;
    s[kind].id = id;
    if (kind !== 'bow') s[kind].progress = 0;
    s[kind].luck = 0;
    if (kind === 'bow') s.bow.lucky = 0;
    return true;
  }

  function state(ws) {
    features(ws);
    bag(ws);
    hiddenState(ws);
    bowState(ws);
    xiaoState(ws);
  }

  return {
    init,
    bonuses,
    fire,
    bowFire,
    grant,
    state,
    unlock,
    login(ws) {
      unlock(ws.role);
      state(ws);
    },
    // Using a cung or ống tiêu item is how a player acquires one (the first bow also comes with
    // level 60, see unlock); ám khí comes with level 14.
    use(ws, item) {
      const bowDef = table.bow.find((row) => row.itemId === item.id);
      const xiaoDef = table.dongxiao.find((row) => row.itemId === item.id);
      if (!bowDef && !xiaoDef) return false;
      const s = init(ws.role);
      const kind = bowDef ? 'bow' : 'xiao',
        def = bowDef || xiaoDef;
      if (s[kind].id >= def.id) {
        notice(ws, 'Binh khí hiện tại đã tốt hơn vật phẩm này.');
        return true;
      }
      item.count--;
      grant(ws.role, kind, def.id);
      if (kind === 'bow') bowState(ws);
      else xiaoState(ws);
      changed(ws);
      notice(ws, 'Đã nhận ' + def.name + '.');
      return true;
    },
    handle(ws, id, b) {
      if (id !== 780 && id !== 784 && id !== 788) return false;
      if (!b.length) throw Error('weapon packet length');
      if (!ws.ready) return true;
      if (id === 780) return hidden(ws, b);
      if (id === 784) return bow(ws, b);
      return xiao(ws, b);
    },
  };
};
module.exports.init = init;
module.exports.bonuses = bonuses;
module.exports.table = table;
module.exports.ITEM = ITEM;
module.exports.NEED_LEVEL = NEED_LEVEL;
module.exports.luckRules = luckRules;
