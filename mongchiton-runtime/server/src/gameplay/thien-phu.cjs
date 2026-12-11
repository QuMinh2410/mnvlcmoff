// Thiên Phú (talents: đoán mệnh / khảm nạm / hoàn tinh / ghép) — newer build 29ee050459b0, m-thien-phu.
//   Panel + store/packets: src/chunk-ETJ6J24R.js (enums `J`/`Z`; readers `st`/`ot`; wiring in main.js).
//   C 0xe38b (58251) View:       (empty)
//   C 0xe38d (58253) Refresh:    (empty)                 -- làm mới (đổi hệ đoán)
//   C 0xe38f (58255) Guess:      (empty)                 -- đoán mệnh (quay)
//   C 0xe393 (58259) Claim:      (empty)                 -- nhận thiên phú vừa đoán
//   C 0xe3bd (58301) InlayView:  (empty)
//   C 0xe3bf (58303) Forget:     u8 slot
//   C 0xe3c1 (58305) Wake:       u8 slot, u8 flag
//   C 0xe3c3 (58307) Inlay:      op0 -> u8(0),i32 id,i16 slot,u8 flag ; op1 -> u8(1),u8 from,u8 to
//   C 0xe3d5 (58325) Fuse:       u8 count, count*i32 id
//   S 0xe38c (58252) Info:       u8 flags, i32 doanFree, i32 nghichLan, i32 moiFree, i32 moiGia,
//                                i32 cho, u8 choO, u8 vongCount, vongCount*(i32 id,u8 hot),
//                                i64 hp, i64 mp, i64 pp, i64 atk, i64 crit, i64 def, i64 dodge,
//                                i32 pctMp, i32 pctPp, i32 strong, i64 tang
//   S 0xe390 (58256) Guess:      u8 result, i32 (ignored)
//   S 0xe3be (58302) Inlay:      i32 hoanTinh, i32 soHoanTinh, u8 oCount,
//                                oCount*(u8 he,i32 id,u8 state,i64 gia,u32 han,i32 dong,i32 khi,i32 tang)
//   S 0xe3d8 (58328) Fuse:       u8 ok, i32 (ignored)
//   (S 0xe394/0xe3c0 Claim/Result are declared in the client enum but have NO on() handler, so the
//    server never emits them: it re-pushes Info / Inlay after each action instead.)
// ADD-SAFE: 58251-58328 are a fresh range above the core max; the mirrored build 7c1bebf98598 has no
// Thiên Phú panel and never sends these -> dormant. Talent ids are derived from the captured bases;
// the stat magnitudes, fortune odds and fuse recipe are LOCAL (server/data/thien-phu.json). The i64
// fields are written big-endian via Buffer.writeBigInt64BE. See docs/PROTOCOL-THIEN-PHU.md.
const rules = require('../../data/thien-phu.json');

const C_VIEW = 0xe38b, C_REFRESH = 0xe38d, C_GUESS = 0xe38f, C_CLAIM = 0xe393, C_INLAYVIEW = 0xe3bd,
  C_FORGET = 0xe3bf, C_WAKE = 0xe3c1, C_INLAY = 0xe3c3, C_FUSE = 0xe3d5;
const S_INFO = 0xe38c, S_GUESS = 0xe390, S_INLAY = 0xe3be, S_FUSE = 0xe3d8;
const FLAG_INLAY = 0x1; // Wm in the client: enables the khảm-nạm sub-panel
const ATTR_KEY = { 1: 'atk', 2: 'def', 3: 'crit', 4: 'dodge', 5: 'hp', 6: 'pp', 7: 'mp' };

function talentInfo(id) {
  const { permBase, tempBase, heOrder } = rules;
  let base, perm;
  if (id >= permBase && id < permBase + heOrder.length * rules.loaiPerHe) { base = permBase; perm = true; }
  else if (id >= tempBase && id < tempBase + heOrder.length * rules.loaiPerHe) { base = tempBase; perm = false; }
  else return null;
  const off = id - base;
  return { he: heOrder[Math.floor(off / rules.loaiPerHe)], loai: (off % rules.loaiPerHe) + 1, perm };
}
function talentId(he, loai, perm) {
  const i = rules.heOrder.indexOf(he);
  if (i < 0) return 0;
  return (perm ? rules.permBase : rules.tempBase) + i * rules.loaiPerHe + (loai - 1);
}

function init(r) {
  r.thienphu ||= { talents: [], inlay: [], free: {}, curHe: rules.heOrder[0], pending: 0 };
  const t = r.thienphu;
  if (!Array.isArray(t.talents)) t.talents = [];
  if (!Array.isArray(t.inlay)) t.inlay = [];
  if (!t.free || typeof t.free !== 'object') t.free = {};
  if (t.free.doan === undefined) t.free.doan = rules.fortune.doanFree | 0;
  if (t.free.moi === undefined) t.free.moi = rules.fortune.moiFree | 0;
  if (!t.curHe) t.curHe = rules.heOrder[0];
  return t;
}
const owns = (t) => t.talents.length > 0 || t.inlay.length > 0;
// Clamp to a safe 53-bit range before BigInt so display totals never throw.
const i64 = (w, v) => w.num('writeBigInt64BE', 8, BigInt(Math.trunc(Math.max(-9e15, Math.min(9e15, v || 0)))));

module.exports = function createThienPhu({ send, save = () => {} }) {
  function stats(t) {
    const s = { atk: 0, def: 0, crit: 0, dodge: 0, hp: 0, pp: 0, mp: 0 };
    for (const v of t.talents) {
      const info = talentInfo(v.id);
      if (!info) continue;
      const key = ATTR_KEY[info.he];
      if (key) s[key] += rules.statPerTalent[key] || 0;
    }
    return s;
  }
  function info(ws) {
    const t = init(ws.role), s = stats(t);
    const tang = s.atk + s.def + s.crit + s.dodge + s.hp + s.pp + s.mp;
    send(ws, S_INFO, (w) => {
      w.u8(FLAG_INLAY);
      w.i32(t.free.doan | 0).i32(0).i32(t.free.moi | 0).i32(rules.fortune.moiGia | 0).i32(0).u8(0);
      w.u8(Math.min(255, t.talents.length));
      for (const v of t.talents.slice(0, 255)) w.i32(v.id).u8(v.hot ? 1 : 0);
      i64(w, s.hp); i64(w, s.mp); i64(w, s.pp); i64(w, s.atk); i64(w, s.crit); i64(w, s.def); i64(w, s.dodge);
      w.i32(0).i32(0).i32(0);
      i64(w, tang);
    });
  }
  function inlayState(ws) {
    const t = init(ws.role);
    send(ws, S_INLAY, (w) => {
      w.i32(t.hoanTinh | 0).i32(t.inlay.length);
      w.u8(Math.min(255, t.inlay.length));
      for (const o of t.inlay.slice(0, 255))
        w.u8(o.he | 0).i32(o.id | 0).u8(o.state | 0)
          .num('writeBigInt64BE', 8, BigInt(Math.trunc(o.gia || 0)))
          .u32(o.han >>> 0).i32(o.dong | 0).i32(o.khi | 0).i32(o.tang | 0);
    });
  }

  function refresh(ws) {
    const t = init(ws.role);
    const order = rules.heOrder, i = order.indexOf(t.curHe);
    t.curHe = order[(i + 1) % order.length];
    if (t.free.moi > 0) t.free.moi -= 1;
    save(); info(ws);
  }
  function guess(ws) {
    const t = init(ws.role);
    const result = Math.floor(Math.random() * rules.fortune.segments);
    const perm = Math.random() * 10000 < rules.fortune.permChance;
    t.pending = talentId(t.curHe, result + 1, perm);
    if (t.free.doan > 0) t.free.doan -= 1;
    save();
    send(ws, S_GUESS, (w) => w.u8(result).i32(0));
  }
  function claim(ws) {
    const t = init(ws.role);
    if (t.pending) {
      if (!t.talents.some((v) => v.id === t.pending)) t.talents.push({ id: t.pending, hot: false });
      t.pending = 0;
      save();
    }
    info(ws);
  }
  function forget(ws, slot) {
    const t = init(ws.role);
    if (slot >= 0 && slot < t.inlay.length) { t.inlay.splice(slot, 1); save(); }
    inlayState(ws);
  }
  function wake(ws, slot) {
    const t = init(ws.role);
    if (slot >= 0 && slot < t.inlay.length) { const o = t.inlay[slot]; o.state = o.state ? 0 : 1; save(); }
    inlayState(ws);
  }
  function inlay(ws, id, slot) {
    const t = init(ws.role), info2 = talentInfo(id);
    // Inlay a talent the role owns into the given slot.
    if (info2 && t.talents.some((v) => v.id === id)) {
      const entry = { he: info2.he, id, state: 1, gia: 0, han: 0, dong: 0, khi: 0, tang: 0 };
      if (slot >= 0 && slot < t.inlay.length) t.inlay[slot] = entry;
      else t.inlay.push(entry);
      save();
    }
    inlayState(ws);
  }
  function moveInlay(ws, from, to) {
    const t = init(ws.role);
    if (from >= 0 && from < t.inlay.length && to >= 0 && to < t.inlay.length) {
      const tmp = t.inlay[from]; t.inlay[from] = t.inlay[to]; t.inlay[to] = tmp; save();
    }
    inlayState(ws);
  }
  function fuse(ws, ids) {
    const t = init(ws.role);
    let ok = false;
    if (ids.length >= rules.fuse.need) {
      const infos = ids.map(talentInfo);
      const he = infos[0] && infos[0].he;
      const allSame = infos.every((x) => x && x.he === he);
      const owned = ids.every((id) => t.talents.some((v) => v.id === id));
      if (allSame && owned) {
        for (const id of ids.slice(0, rules.fuse.need)) {
          const idx = t.talents.findIndex((v) => v.id === id);
          if (idx >= 0) t.talents.splice(idx, 1);
        }
        const loai = Math.min(rules.loaiPerHe, (infos[0].loai || 1) + 1);
        t.talents.push({ id: talentId(he, loai, infos[0].perm), hot: false });
        ok = true;
        save();
      }
    }
    send(ws, S_FUSE, (w) => w.u8(ok ? 1 : 0).i32(0));
    info(ws);
  }

  function handle(ws, id, b) {
    switch (id) {
      case C_VIEW: if (b.length !== 0) throw Error('tp view length'); if (ws.ready) info(ws); return true;
      case C_INLAYVIEW: if (b.length !== 0) throw Error('tp inlayview length'); if (ws.ready) inlayState(ws); return true;
      case C_REFRESH: if (b.length !== 0) throw Error('tp refresh length'); if (ws.ready) refresh(ws); return true;
      case C_GUESS: if (b.length !== 0) throw Error('tp guess length'); if (ws.ready) guess(ws); return true;
      case C_CLAIM: if (b.length !== 0) throw Error('tp claim length'); if (ws.ready) claim(ws); return true;
      case C_FORGET: if (b.length !== 1) throw Error('tp forget length'); if (ws.ready) forget(ws, b[0]); return true;
      case C_WAKE: if (b.length !== 2) throw Error('tp wake length'); if (ws.ready) wake(ws, b[0]); return true;
      case C_INLAY:
        if (!b.length) throw Error('tp inlay length');
        if (b[0] === 0) { if (b.length !== 8) throw Error('tp inlay length'); if (ws.ready) inlay(ws, b.readInt32BE(1), b.readInt16BE(5)); }
        else { if (b.length !== 3) throw Error('tp inlay length'); if (ws.ready) moveInlay(ws, b[1], b[2]); }
        return true;
      case C_FUSE: {
        if (!b.length) throw Error('tp fuse length');
        const n = b[0];
        if (b.length !== 1 + n * 4) throw Error('tp fuse length');
        if (ws.ready) { const ids = []; for (let i = 0; i < n; i++) ids.push(b.readInt32BE(1 + i * 4)); fuse(ws, ids); }
        return true;
      }
      default: return false;
    }
  }
  function add(r) {
    if (!r?.thienphu) return [0, 0, 0, 0, 0, 0, 0];
    const s = stats(init(r));
    // Scale talent bonuses meaningfully for combat while preserving wire display.
    return [s.atk * 500, s.def * 500, s.crit * 250, s.dodge * 250, s.hp * 500, s.mp * 100, s.pp * 100];
  }
  function summary(r) {
    const t = init(r);
    const s = stats(t);
    const combat = add(r);
    return {
      curHe: t.curHe,
      curHeName: rules.attrNames?.[String(t.curHe)] || `Hệ ${t.curHe}`,
      pending: t.pending || 0,
      pendingInfo: t.pending ? talentInfo(t.pending) : null,
      freeDoan: t.free.doan | 0,
      freeMoi: t.free.moi | 0,
      copper: r.copper || 0,
      talents: t.talents.map((v) => {
        const ti = talentInfo(v.id);
        return {
          id: v.id,
          hot: !!v.hot,
          he: ti?.he || 0,
          heName: rules.attrNames?.[String(ti?.he)] || '?',
          loai: ti?.loai || 0,
          perm: !!ti?.perm,
        };
      }),
      stats: { atk: combat[0], def: combat[1], crit: combat[2], dodge: combat[3], hp: combat[4], mp: combat[5], pp: combat[6] },
      rawStats: s,
    };
  }
  function doRefresh(r) {
    const t = init(r);
    const order = rules.heOrder, i = order.indexOf(t.curHe);
    t.curHe = order[(i + 1) % order.length];
    if (t.free.moi > 0) t.free.moi -= 1;
    save();
    return { ok: true, message: `Đã đổi hệ đoán sang ${rules.attrNames?.[String(t.curHe)] || t.curHe}!` };
  }
  function doGuess(r) {
    const t = init(r);
    if (t.free.doan > 0) {
      t.free.doan -= 1;
    } else {
      const fee = 20000;
      if ((r.copper || 0) < fee) return { ok: false, error: `Cần ${fee.toLocaleString('vi-VN')} đồng để đoán mệnh.` };
      r.copper -= fee;
    }
    const result = Math.floor(Math.random() * rules.fortune.segments);
    const perm = Math.random() * 10000 < rules.fortune.permChance;
    t.pending = talentId(t.curHe, result + 1, perm);
    save();
    const heName = rules.attrNames?.[String(t.curHe)] || `Hệ ${t.curHe}`;
    return { ok: true, message: `Đoán trúng Thiên Phú ${heName} bậc ${result + 1} (${perm ? 'Vĩnh viễn' : 'Tạm'})! Bấm Nhận để kích hoạt.` };
  }
  function doClaim(r) {
    const t = init(r);
    if (!t.pending) return { ok: false, error: 'Chưa có Thiên Phú nào chờ nhận.' };
    const dup = t.talents.some((v) => v.id === t.pending);
    if (!dup) t.talents.push({ id: t.pending, hot: false });
    t.pending = 0;
    save();
    return { ok: true, message: dup ? 'Thiên Phú này đã sở hữu (bỏ qua trùng lặp).' : 'Đã nhận Thiên Phú & cộng thẳng vào thuộc tính chiến đấu!' };
  }

  // Dormant for the mirror: only push if the role actually has talents.
  function login(ws) { if (owns(init(ws.role))) info(ws); }

  return {
    init, handle, login, info, inlayState, talentId, talentInfo, add, summary, doRefresh, doGuess, doClaim,
    packets: {
      C_VIEW, C_REFRESH, C_GUESS, C_CLAIM, C_INLAYVIEW, C_FORGET, C_WAKE, C_INLAY, C_FUSE,
      S_INFO, S_GUESS, S_INLAY, S_FUSE,
      sizes: { [C_VIEW]: 0, [C_REFRESH]: 0, [C_GUESS]: 0, [C_CLAIM]: 0, [C_INLAYVIEW]: 0, [C_FORGET]: 1, [C_WAKE]: 2 },
    },
  };
};
module.exports.init = init;
module.exports.talentInfo = talentInfo;
module.exports.talentId = talentId;
module.exports.packets = {
  C_VIEW, C_REFRESH, C_GUESS, C_CLAIM, C_INLAYVIEW, C_FORGET, C_WAKE, C_INLAY, C_FUSE,
  S_INFO, S_GUESS, S_INLAY, S_FUSE,
  sizes: { [C_VIEW]: 0, [C_REFRESH]: 0, [C_GUESS]: 0, [C_CLAIM]: 0, [C_INLAYVIEW]: 0, [C_FORGET]: 1, [C_WAKE]: 2 },
};
module.exports.rules = rules;
