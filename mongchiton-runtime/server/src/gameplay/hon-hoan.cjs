// Hồn Hoàn (soul-ring) — ported from newer build 29ee050459b0, module m-hon-hoan.
//   Panel + store/packets: src/chunk-V25OWYHH.js (ids `J` enum; reader `nt`; socket wiring in main.js).
//   C 0xc58 (3160) Open:   (empty)
//   C 0xc5a (3162) Up:     (empty)                         -- nâng cấp +1 (Hồn Nguyên Đơn)
//   C 0xc5b (3163) Break:  u8 guard                        -- đột phá qua mốc 10 (Đột Phá Hồn Lực)
//   C 0xc5c (3164) Pick:   i32 skill, u8 flag              -- chọn kỹ năng Hồn Vực
//   C 0xc5d (3165) Move:   i16 pos, u8 kind(9=khảm,2=tháo), i16 target  -- socket/unsocket huân chương
//   C 0xc5e (3166) Unlock: i16 pos                         -- mở khóa vị trí Hồn Cốt 5/6
//   S 0xc59 (3161) State:  i32 who, u8 open, i32 lv, i32 needUp, i32 skillLv, i32 needBreak,
//                          i32 needGuard, f64 bao, f64 ne, f64 wg, f64 wf, u8 slotCount,
//                          slotCount*(i16 pos, u8 open, i32 unlock, i32 tier, u8 hasInst,[item inst]),
//                          i32 pick
// ADD-SAFE: 3160-3166 are a fresh range the mirrored build 7c1bebf98598 never uses -> dormant for it.
// Level / breakthrough / skill-pick / cell-unlock are implemented from server/data/hon-hoan.json (LOCAL).
// Socketing huân chương into a Hồn Cốt cell (Move) needs the newer-build resist pipeline + huân chương
// catalog (server-authoritative, not carried by the client): the wire is handled but kept a safe no-op
// (cells stay empty, hasInst=0), so this module never needs the item-instance sub-reader. The 4 f64
// stats are display-only. See docs/PROTOCOL-HON-HOAN.md.
const rules = require('../../data/hon-hoan.json');

const C_OPEN = 0xc58, C_UP = 0xc5a, C_BREAK = 0xc5b, C_PICK = 0xc5c, C_MOVE = 0xc5d, C_UNLOCK = 0xc5e;
const S_STATE = 0xc59;
const CELLS = rules.cells;

function init(r) {
  r.honhoan ||= { lv: 0, broken: [], skill: 0, cells: {} };
  const h = r.honhoan;
  if (!Array.isArray(h.broken)) h.broken = [];
  if (!h.cells || typeof h.cells !== 'object') h.cells = {};
  h.lv = Math.max(0, Math.min(rules.maxLevel, h.lv | 0));
  return h;
}
const bag = (r) => (r.inventory?.slots || []).filter((it) => (it.slot || 0) >= 100);
const count = (r, id) =>
  id ? bag(r).reduce((n, it) => (it.id === id ? n + (it.count || 0) : n), 0) : 0;
function spend(r, id, n) {
  let left = n;
  for (const it of bag(r)) if (it.id === id && left > 0) { const t = Math.min(left, it.count || 0); it.count -= t; left -= t; }
  if (r.inventory) r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
  return left === 0;
}
// A break gate sits on each positive multiple of breakEvery that has not been broken through yet.
const atGate = (h) => h.lv > 0 && h.lv % rules.breakEvery === 0 && !h.broken.includes(h.lv);
const skillLevel = (h) => rules.skillMilestones.filter((m) => h.lv >= m).length;
// Cell `pos` (1..CELLS): cells 1..4 open at cellTiers[]; cells 5,6 are item-unlocked (state.cells[pos]).
function cellTier(pos) { return pos <= rules.cellTiers.length ? rules.cellTiers[pos - 1] : 0; }
function cellOpen(h, pos) {
  if (pos <= rules.cellTiers.length) return h.lv >= cellTier(pos);
  return !!h.cells[pos];
}

module.exports = function createHonHoan({ send, save = () => {}, onChange = () => {} }) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));

  function write(w, r) {
    const h = init(r);
    const gate = atGate(h);
    w.i32(r.id);
    w.u8(1); // open: feature available
    w.i32(h.lv);
    w.i32(gate ? 0 : rules.upgradeCost);       // needUp (0 while a break gate blocks upgrading)
    w.i32(skillLevel(h));
    w.i32(gate ? rules.breakCost : 0);          // needBreak
    w.i32(gate ? rules.guardCost : 0);          // needGuard
    w.f64(h.lv * rules.stat.bao).f64(h.lv * rules.stat.ne).f64(h.lv * rules.stat.wg).f64(h.lv * rules.stat.wf);
    w.u8(CELLS);
    for (let pos = 1; pos <= CELLS; pos++) {
      const open = cellOpen(h, pos);
      w.i16(pos).u8(open ? 1 : 0).i32(open ? 0 : cellTier(pos)).i32(cellTier(pos)).u8(0); // hasInst=0 (socket is a no-op)
    }
    w.i32(h.skill | 0); // pick
  }
  function state(ws) { send(ws, S_STATE, (w) => write(w, ws.role)); }
  function changed(ws) { save(); state(ws); onChange(ws); }

  function up(ws) {
    const r = ws.role, h = init(r);
    if (h.lv >= rules.maxLevel) { notice(ws, 'Hồn Hoàn đã đạt cấp tối đa.'); return state(ws); }
    if (atGate(h)) { notice(ws, 'Cần đột phá trước khi nâng tiếp.'); return state(ws); }
    if (count(r, rules.materials.upgrade) < rules.upgradeCost) { notice(ws, 'Không đủ Hồn Nguyên Đơn'); return state(ws); }
    spend(r, rules.materials.upgrade, rules.upgradeCost);
    h.lv += 1;
    changed(ws);
  }
  function brk(ws, guard) {
    const r = ws.role, h = init(r);
    if (!atGate(h)) { notice(ws, 'Chưa tới mốc đột phá.'); return state(ws); }
    if (count(r, rules.materials.break) < rules.breakCost) { notice(ws, 'Không đủ Đột Phá Hồn Lực'); return state(ws); }
    if (guard && count(r, rules.materials.guard) < rules.guardCost) { notice(ws, 'Không đủ Linh Phách Hộ Thể'); return state(ws); }
    spend(r, rules.materials.break, rules.breakCost);
    if (guard) spend(r, rules.materials.guard, rules.guardCost);
    if (Math.random() * 10000 < rules.breakRate) {
      h.broken.push(h.lv); // success: the gate is passed, upgrading resumes
    } else if (!guard) {
      const floor = Math.max(0, ...h.broken); // never below the last broken milestone
      h.lv = Math.max(floor, h.lv - (1 + Math.floor(Math.random() * 9)));
      notice(ws, 'Đột phá thất bại, Hồn Hoàn bị giảm cấp.');
    } else {
      notice(ws, 'Đột phá thất bại, Linh Phách Hộ Thể đã bảo vệ cấp hiện tại.');
    }
    changed(ws);
  }
  function pick(ws, skill) {
    const h = init(ws.role);
    const unlocked = rules.skills.filter((_, i) => h.lv >= rules.skillMilestones[i]);
    if (skill !== 0 && !unlocked.includes(skill)) { notice(ws, 'Kỹ năng Hồn Vực này chưa mở khóa.'); return state(ws); }
    h.skill = skill;
    changed(ws);
  }
  function unlock(ws, pos) {
    const r = ws.role, h = init(r);
    if (pos <= rules.cellTiers.length) { notice(ws, 'Vị trí này tự mở theo cấp Hồn Hoàn.'); return state(ws); }
    if (pos < 1 || pos > CELLS) return state(ws);
    if (h.cells[pos]) { notice(ws, 'Vị trí Hồn Cốt này đã mở.'); return state(ws); }
    if (count(r, rules.materials.cellUnlock) < rules.cellUnlockCost) { notice(ws, 'Không đủ Hồn Cốt Khải Giới'); return state(ws); }
    spend(r, rules.materials.cellUnlock, rules.cellUnlockCost);
    h.cells[pos] = true;
    changed(ws);
  }
  // Socketing (kind 9) / unsocketing (kind 2) a huân chương into a Hồn Cốt cell. The resist pipeline
  // and huân chương catalog are server-authoritative and not carried by the client, so this is a safe
  // no-op: it re-pushes State (cells stay empty). Documented in docs/PROTOCOL-HON-HOAN.md.
  function move(ws) { state(ws); }

  function handle(ws, id, b) {
    switch (id) {
      case C_OPEN: if (b.length !== 0) throw Error('honhoan open length'); if (ws.ready) { init(ws.role); state(ws); } return true;
      case C_UP: if (b.length !== 0) throw Error('honhoan up length'); if (ws.ready) up(ws); return true;
      case C_BREAK: if (b.length !== 1) throw Error('honhoan break length'); if (ws.ready) brk(ws, b[0] !== 0); return true;
      case C_PICK: if (b.length !== 5) throw Error('honhoan pick length'); if (ws.ready) pick(ws, b.readInt32BE(0)); return true;
      case C_MOVE: if (b.length !== 5) throw Error('honhoan move length'); if (ws.ready) move(ws); return true;
      case C_UNLOCK: if (b.length !== 2) throw Error('honhoan unlock length'); if (ws.ready) unlock(ws, b.readInt16BE(0)); return true;
      default: return false;
    }
  }
  function add(r) {
    if (!r?.honhoan) return [0, 0, 0, 0, 0, 0, 0];
    const h = init(r);
    if (h.lv <= 0) return [0, 0, 0, 0, 0, 0, 0];
    const atk = Math.floor(h.lv * rules.stat.wg * 2500);
    const def = Math.floor(h.lv * rules.stat.wf * 15000);
    const crit = Math.floor(h.lv * rules.stat.bao * 500);
    const dodge = Math.floor(h.lv * rules.stat.ne * 500);
    const hp = Math.floor(h.lv * 120000);
    return [atk, def, crit, dodge, hp, 0, 0];
  }
  function summary(r) {
    const h = init(r);
    const s = add(r);
    return {
      lv: h.lv,
      maxLevel: rules.maxLevel,
      atGate: atGate(h),
      skillLevel: skillLevel(h),
      pickedSkill: h.skill | 0,
      skills: rules.skills.map((id, i) => ({ id, milestone: rules.skillMilestones[i], unlocked: h.lv >= rules.skillMilestones[i] })),
      cells: Array.from({ length: CELLS }, (_, i) => ({ pos: i + 1, open: cellOpen(h, i + 1), tier: cellTier(i + 1) })),
      materials: {
        upgrade: count(r, rules.materials.upgrade),
        break: count(r, rules.materials.break),
        guard: count(r, rules.materials.guard),
      },
      copper: r.copper || 0,
      stats: { atk: s[0], def: s[1], crit: s[2], dodge: s[3], hp: s[4] },
    };
  }
  function doUp(r) {
    const h = init(r);
    if (h.lv >= rules.maxLevel) return { ok: false, error: 'Hồn Hoàn đã đạt cấp tối đa.' };
    if (atGate(h)) return { ok: false, error: 'Đang ở mốc 10 cấp, hãy Đột Phá trước khi nâng tiếp.' };
    if (count(r, rules.materials.upgrade) >= rules.upgradeCost) {
      spend(r, rules.materials.upgrade, rules.upgradeCost);
    } else {
      const fee = 50000;
      if ((r.copper || 0) < fee) return { ok: false, error: `Cần Hồn Nguyên Đơn hoặc ${fee.toLocaleString('vi-VN')} đồng.` };
      r.copper -= fee;
    }
    h.lv += 1;
    save();
    return { ok: true, message: `Nâng Hồn Hoàn lên cấp ${h.lv}!` };
  }
  function doBreak(r, guard) {
    const h = init(r);
    if (!atGate(h)) return { ok: false, error: 'Chưa tới mốc đột phá.' };
    if (count(r, rules.materials.break) >= rules.breakCost) {
      spend(r, rules.materials.break, rules.breakCost);
    } else {
      const fee = 150000;
      if ((r.copper || 0) < fee) return { ok: false, error: `Cần Đột Phá Hồn Lực hoặc ${fee.toLocaleString('vi-VN')} đồng.` };
      r.copper -= fee;
    }
    if (guard) {
      if (count(r, rules.materials.guard) >= rules.guardCost) spend(r, rules.materials.guard, rules.guardCost);
      else {
        const gFee = 100000;
        if ((r.copper || 0) < gFee) return { ok: false, error: `Cần Linh Phách Hộ Thể hoặc ${gFee.toLocaleString('vi-VN')} đồng.` };
        r.copper -= gFee;
      }
    }
    if (Math.random() * 10000 < rules.breakRate) {
      h.broken.push(h.lv);
      save();
      return { ok: true, message: `Đột phá mốc ${h.lv} thành công! Có thể tiếp tục nâng cấp Hồn Hoàn.` };
    }
    if (!guard) {
      const floor = Math.max(0, ...h.broken);
      h.lv = Math.max(floor, h.lv - (1 + Math.floor(Math.random() * 4)));
      save();
      return { ok: true, message: `Đột phá thất bại, Hồn Hoàn giảm xuống cấp ${h.lv}.` };
    }
    save();
    return { ok: true, message: `Đột phá thất bại nhưng đã được bảo vệ giữ nguyên cấp ${h.lv}.` };
  }
  function doPick(r, skill) {
    const h = init(r);
    const unlocked = rules.skills.filter((_, i) => h.lv >= rules.skillMilestones[i]);
    if (skill !== 0 && !unlocked.includes(skill)) return { ok: false, error: 'Kỹ năng Hồn Vực này chưa mở khóa.' };
    h.skill = skill;
    save();
    return { ok: true, message: skill ? `Đã chọn kỹ năng Hồn Vực #${skill}!` : 'Đã gỡ kỹ năng Hồn Vực.' };
  }

  // Dormant for the mirror: only push if the role actually has Hồn Hoàn progress.
  function login(ws) { if (init(ws.role).lv > 0) state(ws); }

  return {
    init, handle, login, state, add, summary, doUp, doBreak, doPick,
    packets: {
      C_OPEN, C_UP, C_BREAK, C_PICK, C_MOVE, C_UNLOCK, S_STATE,
      sizes: { [C_OPEN]: 0, [C_UP]: 0, [C_BREAK]: 1, [C_PICK]: 5, [C_MOVE]: 5, [C_UNLOCK]: 2 },
    },
  };
};
module.exports.init = init;
module.exports.packets = {
  C_OPEN, C_UP, C_BREAK, C_PICK, C_MOVE, C_UNLOCK, S_STATE,
  sizes: { [C_OPEN]: 0, [C_UP]: 0, [C_BREAK]: 1, [C_PICK]: 5, [C_MOVE]: 5, [C_UNLOCK]: 2 },
};
module.exports.rules = rules;
