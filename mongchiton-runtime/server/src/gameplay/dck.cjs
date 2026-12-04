// Dịch Cân Kinh, the first tab of the client's "Công pháp" panel.
// Wire layout read out of the original client, build 7c1bebf98598: the opcode tables and the
// DckState reader `mt` are in chunk-TT4VHDC7; the page class `Ff` (rows[view - 1] for the thức on
// show, rows[state.grade] for the learn drawer, `DckLearn` = `u8 min(grade + 1, 255) · u8 direct`)
// is inline in main.js. Balance data is resolved-data/client-data/kungfu.json (`dichCanKinh`,
// `props.dck*`, `special.skillCachKhong/skillTuHang/skillHoatHuyet`, `items`); the numbers that
// table does not carry are in server/data/kungfu-rules.json. See docs/PROTOCOL-DOC-CO.md.
//
// The thức count is also the "Rèn luyện" stance skill 90001 (Dịch Cân Hoạt Huyết) reads from
// r.training.dichCanKinhStance in gameplay.cjs, so sync() keeps that field in step with r.dck.grade
// instead of keeping a second copy of the rule.
const {
  data,
  rules,
  itemName,
  count,
  take,
  grantSkill,
  S_RESULT,
  S_LOOK,
  C_GM,
  OP_LEARN,
  STATUS,
  MIX_SLOTS,
} = require("./kungfu-common.cjs");
const props = data.props || {};
const special = data.special || {};
const local = rules.dck;
// Twelve thức, ids 1..12, in client order.
const rows = (data.dichCanKinh || []).slice().sort((a, b) => a.id - b.id);

const C_VIEW = 760; // L.DckView  0x2f8, `u8 part` (1 = the learn drawer just opened)
const C_LEARN = 761; // L.DckLearn 0x2f9, `u8 grade · u8 direct`
const S_STATE = 770; // gt.DckState 0x302
const MANUAL = 2; // Bi[].manual for "dck"
const FLAG_BLESS = 1; // `Q`
const FLAG_HOAT_HUYET = 2; // `Z`
// props.dckHoatHuyetSeconds lists the immunity of thức 6..12, the range skill 90001's own text
// names ("Lĩnh ngộ Dịch Cân Kinh thức thứ 6: 1 giây … thức 12: 8 giây"); it ends at the last row.
const seconds = props.dckHoatHuyetSeconds || [];
const HOAT_HUYET_FROM = rows.length - seconds.length + 1;
const healSkills = [special.skillCachKhong, special.skillTuHang].filter(Boolean);

function init(r) {
  if (!r.dck) {
    r.dck = { grade: 0, lucky: 0, jiyuan: 0, bless: false };
    // A stance set before this tab existed (admin "Rèn luyện") becomes the learned thức count.
    const stance = r.training?.dichCanKinhStance;
    if (Number.isInteger(stance) && stance > 0) r.dck.grade = Math.min(rows.length, stance);
  }
  return r.dck;
}
const row = (grade) => rows.find((v) => v.id === grade);
const hoatHuyet = (d) => d.grade >= HOAT_HUYET_FROM && seconds.length > 0;
const hoatHuyetSeconds = (d) =>
  hoatHuyet(d) ? seconds[Math.min(d.grade, rows.length) - HOAT_HUYET_FROM] | 0 : 0;
const flags = (d) => (d.bless ? FLAG_BLESS : 0) | (hoatHuyet(d) ? FLAG_HOAT_HUYET : 0);
// [atk, def, crit, dodge, hp, mp, pp], the vector order gameplay.cjs folds meridian.add into. A row
// is the total at that thức (the skill columns read "+1 … +15", which only make sense as totals).
function add(r) {
  const v = r.dck ? row(r.dck.grade) : null;
  return v ? [v.attack | 0, v.defence | 0, 0, 0, v.hp | 0, v.mp | 0, v.sp | 0] : Array(7).fill(0);
}
// Extra levels on Cách Không Độ Khí / Từ Hàng Phổ Độ ("Lĩnh ngộ thức này có kỹ năng sau: … :+N").
function skillBonus(r, id) {
  const v = r.dck ? row(r.dck.grade) : null;
  if (!v) return 0;
  if (id === special.skillCachKhong) return v.skillCachKhong | 0;
  if (id === special.skillTuHang) return v.skillTuHang | 0;
  return 0;
}
// Grants what the learned thức unlock and mirrors the stance. Returns true when r.known changed.
function sync(r) {
  const d = init(r);
  let changed = false;
  if (d.grade > 0) for (const id of healSkills) changed = grantSkill(r, id) || changed;
  const hh = special.skillHoatHuyet;
  if (hoatHuyet(d)) {
    changed = grantSkill(r, hh) || changed;
    r.training = { ...r.training, dichCanKinhStance: Math.min(d.grade, rows.length) };
  } else {
    // 90001 comes only from Dịch Cân Kinh (its own "[Cách nhận]" line).
    if (hh && r.known?.[hh]) {
      delete r.known[hh];
      changed = true;
    }
    if (r.training) delete r.training.dichCanKinhStance;
  }
  return changed;
}
// Admin edit: a thức count, clamped to the table, with the bar of the next thức.
function set(r, { grade, lucky, jiyuan } = {}) {
  const d = init(r);
  if (grade !== undefined) {
    if (grade !== d.grade) d.bless = false;
    d.grade = Math.max(0, Math.min(rows.length, grade | 0));
  }
  const next = row(d.grade + 1);
  if (lucky !== undefined) d.lucky = Math.max(0, Math.min(next?.luckyMax | 0, lucky | 0));
  else if (!next) d.lucky = 0;
  if (jiyuan !== undefined) d.jiyuan = Math.max(0, Math.min(props.dckJiyuanMax | 0, jiyuan | 0));
  return sync(r);
}

module.exports = function createDck({
  send,
  save,
  onChange = () => {},
  onSkills = () => {},
  random = Math.random,
}) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));
  function state(ws) {
    const r = ws.role,
      d = init(r),
      need = row(d.grade + 1) || rows.at(-1);
    send(ws, S_STATE, (w) =>
      w
        .u8(Math.min(255, d.grade))
        .i32(d.lucky)
        .i32(d.jiyuan)
        .u8(flags(d))
        .i32(hoatHuyetSeconds(d))
        .i32(count(r, need?.item || 0)),
    );
  }
  function result(ws, status, lucky = 0, jiyuan = 0) {
    send(ws, S_RESULT, (w) => w.u8(MANUAL).u8(OP_LEARN).u8(status).i32(lucky).i32(jiyuan));
  }
  // S774 for an inspect path; mainSkill and mix are Giáng Long fields.
  function look(ws, target) {
    const d = init(target);
    send(ws, S_LOOK, (w) => {
      w.u8(MANUAL).i32(target.id).str(target.name || "").u8(Math.min(255, d.grade)).u8(flags(d)).i32(0);
      for (let i = 0; i < MIX_SLOTS; i++) w.i32(0);
    });
  }
  function changed(ws) {
    if (sync(ws.role)) onSkills(ws);
    save();
    state(ws);
    onChange(ws);
  }
  function refuse(ws, text) {
    notice(ws, text);
    result(ws, STATUS.REFUSED);
    state(ws);
  }
  function learn(ws, target, direct) {
    const r = ws.role,
      d = init(r);
    if ((r.level || 0) < (props.dckRequiredLevel || 0))
      return refuse(
        ws,
        "Xin lỗi, chỉ có người chơi đạt cấp " + props.dckRequiredLevel + " mới có thể tu luyện Dịch Cân Kinh.",
      );
    const want = row(d.grade + 1);
    if (!want) return refuse(ws, "Đã lĩnh ngộ đủ " + rows.length + " thức Dịch Cân Kinh.");
    if (target !== want.id) return refuse(ws, "Dịch Cân Kinh không thể lĩnh ngộ vượt cấp.");
    const max = props.dckJiyuanMax | 0;
    if (direct) {
      // "Lĩnh ngộ trực tiếp sẽ không tiêu hao bất kỳ đạo cụ, và nhất định thành công. Sau khi thành
      // công sẽ mất điểm cơ duyên và điểm chúc phúc hiện tại." (the drawer's own confirm text)
      if (!(max > 0 && d.jiyuan >= max)) return refuse(ws, "Điểm cơ duyên chưa đạt giới hạn.");
      d.grade = want.id;
      d.lucky = 0;
      d.jiyuan = 0;
      d.bless = false;
      result(ws, STATUS.OK);
      return changed(ws);
    }
    const error = take(r, [[want.item, want.itemCount | 0]]);
    if (error) return refuse(ws, error);
    // Local: every attempt adds cơ duyên ("Lĩnh ngộ thành công hoặc thất bại, đều sẽ tăng điểm cơ
    // duyên"), the chance is the per-ten-thousand rate plus the blessing, and a full blessing bar is
    // a guaranteed lĩnh ngộ — the same reading dugu.cjs uses.
    const jiyuan = Math.max(0, Math.min(local.jiyuanPerAttempt | 0, max - d.jiyuan));
    d.jiyuan += jiyuan;
    const full = d.lucky >= (want.luckyMax | 0);
    if (full || random() * 10000 < Math.min(10000, (want.rateShow | 0) + d.lucky)) {
      d.grade = want.id;
      d.lucky = 0;
      d.bless = false;
      result(ws, STATUS.OK, 0, jiyuan);
    } else {
      const gain = Math.max(0, Math.min(local.luckyPerFail | 0, (want.luckyMax | 0) - d.lucky));
      d.lucky += gain;
      result(ws, STATUS.FAIL, gain, jiyuan);
    }
    changed(ws);
  }
  // Chúc Phúc Đơn-Dịch Cân: props.dckBlessLucky on the bar of the next thức.
  function use(ws, item) {
    if (item.id !== local.blessItem) return false;
    const r = ws.role,
      d = init(r),
      want = row(d.grade + 1);
    if ((r.level || 0) < (props.dckRequiredLevel || 0)) notice(ws, "Chưa đủ cấp tu luyện Dịch Cân Kinh.");
    else if (!want) notice(ws, "Đã lĩnh ngộ đủ " + rows.length + " thức Dịch Cân Kinh.");
    else if (d.lucky >= (want.luckyMax | 0)) notice(ws, "Điểm chúc phúc đã đầy.");
    else {
      const gain = Math.min(props.dckBlessLucky | 0, (want.luckyMax | 0) - d.lucky);
      item.count--;
      d.lucky += gain;
      d.bless = true;
      send(ws, 112, (w) => w.u8(0).str("Chúc phúc Dịch Cân Kinh +" + gain + "."));
      save();
      state(ws);
    }
    return true;
  }
  function handle(ws, id, b) {
    if (id === C_GM) {
      // The original server's dev grant. Not answered here, whatever the tab.
      if (b.length !== 2) throw Error("kungfu packet length");
      return true;
    }
    if (id !== C_VIEW && id !== C_LEARN) return false;
    if (b.length !== (id === C_VIEW ? 1 : 2)) throw Error("dck packet length");
    if (!ws.ready) return true;
    init(ws.role);
    if (id === C_VIEW) {
      // A thức count that arrived without a learn (saved state, admin) gets its skills here.
      if (sync(ws.role)) {
        save();
        onSkills(ws);
      }
      state(ws);
    } else learn(ws, b[0], b[1] !== 0);
    return true;
  }
  return { init, add, sync, handle, state, look, use, login: (ws) => state(ws) };
};
module.exports.init = init;
module.exports.add = add;
module.exports.sync = sync;
module.exports.set = set;
module.exports.skillBonus = skillBonus;
module.exports.rows = rows;
module.exports.itemName = itemName;
module.exports.HOAT_HUYET_FROM = HOAT_HUYET_FROM;
module.exports.packets = {
  C_VIEW,
  C_LEARN,
  C_GM,
  S_STATE,
  S_RESULT,
  S_LOOK,
  MANUAL,
  STATUS,
  FLAG_BLESS,
  FLAG_HOAT_HUYET,
  sizes: { [C_VIEW]: 1, [C_LEARN]: 2, [C_GM]: 2 },
};
