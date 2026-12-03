// Đan Điền — system 2 of the character window's "Mạch / Rèn luyện / Cảnh Giới / Đan điền" tab
// group. Protocol, readers and captured constants: docs/PROTOCOL-DAN-DIEN.md.
//   C 740 open (u8 system, u32 version)   C 742 action (u8 op, i32 value)
//   S 750 config (system 2)   S 754 state   S 758 result
// Balance lives in ../../data/dantian.json; read its "source" field before trusting a number.
const cfg = require("../../data/dantian.json");
const definitions = require("../../data/skills.json");

const SYSTEM = 2;
const C_OPEN = 740,
  C_ACT = 742,
  S_CONFIG = 750,
  S_STATE = 754,
  S_RESULT = 758,
  S_NOTICE = 112;
const ACT = { Upgrade: 1, Learn: 2, Book: 3, Panel: 4 };
const STATUS = { Fail: 0, OK: 1, Refused: 2 };

// The three underlined labels of the panel tooltip the skill ids of one group each. The grouping is
// the client's own (chunk-YK442HTZ Tt): tab 1 → môn phái, tab 2 → giang hồ, tabs 3/4/5 → khác.
const group = (...tabs) =>
  definitions.filter((s) => tabs.includes(s.tab)).map((s) => s.id);
const schoolSkills = group(1),
  gangsterSkills = group(2),
  otherSkills = group(3, 4, 5);

// skills[i] is carried as { id, level }; everything the config reader wants comes from skills.json so
// the two tables cannot drift. useway is the client's own (mode === 2 ? 2 : 1).
const learnable = cfg.skills.map((s) => {
  const d = definitions.find((x) => x.id === s.id);
  if (!d) throw Error("dantian skill " + s.id + " missing from skills.json");
  return {
    id: d.id,
    level: s.level,
    name: d.name,
    desc: d.desc || "",
    icon: d.icon || 0,
    iconBig: d.iconBig || d.icon || 0,
    coolMs: d.cdOwn || 0,
    useway: d.mode === 2 ? 2 : 1,
    depParam: d.depParam || 0,
    depValue: d.depValue || 0,
  };
});

function init(r) {
  r.dantian ||= { level: 0, lucky: 0, learned: 0, nextActionAt: 0 };
  r.dantian.level = Math.max(0, Math.min(cfg.top, r.dantian.level | 0));
  r.dantian.lucky = Math.max(0, r.dantian.lucky | 0);
  r.dantian.learned &= (1 << cfg.top) - 1;
  return r.dantian;
}

// [atk, def, crit, dodge, hp, mp, pp] — Đan Điền fills slots 0..4 only.
function add(r) {
  const d = init(r),
    sum = Array(7).fill(0);
  for (const row of cfg.levels.slice(0, d.level)) {
    sum[0] += row.atk;
    sum[1] += row.def;
    sum[2] += row.crit;
    sum[3] += row.dodge;
    sum[4] += row.hp;
  }
  return sum;
}

// "+N tầng" for môn phái / giang hồ / khác võ học. A skill-level bonus, not a stat: the skill
// runtime reads it, stats() does not.
function tiers(r) {
  const d = init(r),
    out = { school: 0, gangster: 0, others: 0 };
  for (const row of cfg.levels.slice(0, d.level)) {
    out.school += row.school;
    out.gangster += row.gangster;
    out.others += row.others;
  }
  return out;
}

const learned = (d, i) => (d.learned & (1 << i)) !== 0;

module.exports = function createDantian({
  send,
  save,
  onChange,
  learnSkill = () => {},
  random = Math.random,
  now = Date.now,
}) {
  function config(ws) {
    send(ws, S_CONFIG, (w) => {
      w.u8(SYSTEM).u32(cfg.version).u8(cfg.top);
      for (const row of cfg.levels) {
        w.u8(row.id)
          .str(row.name)
          .u8(row.maxSkill)
          .i32(row.atk)
          .i32(row.def)
          .i32(row.crit)
          .i32(row.dodge)
          .i32(row.hp)
          .u8(row.school)
          .u8(row.gangster)
          .u8(row.others)
          .str(row.itemName)
          .i32(row.itemId)
          .i32(row.itemCount)
          .u16(row.rate)
          .i32(row.luckyMin)
          .i32(row.luckyMax);
        for (const list of [schoolSkills, gangsterSkills, otherSkills]) {
          w.u8(list.length);
          for (const id of list) w.i32(id);
        }
      }
      w.u8(learnable.length);
      for (const s of learnable)
        w.i32(s.id)
          .str(s.name)
          .str(s.desc)
          .i32(s.icon)
          .i32(s.iconBig)
          .i32(s.coolMs)
          .u8(s.useway)
          .u8(s.depParam)
          .i32(s.depValue);
      w.i32(cfg.itemPill).i32(cfg.itemAdvanced).u8(cfg.items.length);
      for (const it of cfg.items) w.i32(it.id).str(it.name).i32(it.icon);
    });
  }

  // `open` and `unlocked` are always 1 here. The original gated the panel on the Trưởng Lão quest in
  // Tương Dương and each level on the cấp-65 side quest; this server has one captured quest, so a
  // quest gate would make Đan Điền permanently unreachable. See the protocol doc.
  function state(ws) {
    const r = ws.role,
      d = init(r);
    send(ws, S_STATE, (w) =>
      w
        .u8(1)
        .u8(1)
        .u8(d.level)
        .i32(d.lucky)
        .u8(d.learned)
        // Qi swirls: res/data/mc/dantian/<party>/<level>.swf. The spouse's pair needs the marriage
        // module, which is not wired in, so they stay hidden.
        .u8(d.level > 0 ? r.party || 0 : 0)
        .u8(0)
        .u8(0),
    );
  }

  function result(ws, act, status, a = 0, b = 0) {
    send(ws, S_RESULT, (w) =>
      w.u8(SYSTEM).u8(act).u8(status).i32(a).i32(b),
    );
  }

  function refuse(ws, act, text) {
    send(ws, S_NOTICE, (w) => w.u8(1).str(text));
    result(ws, act, STATUS.Refused);
    state(ws);
    return true;
  }

  // Same shape as meridian.cjs: count first, then spend, so a partial deduction is impossible.
  function consume(r, items) {
    const need = new Map();
    for (const [id, count] of items)
      if (count > 0) need.set(id, (need.get(id) || 0) + count);
    const slots = r.inventory?.slots || [];
    for (const [id, count] of need)
      if (
        slots
          .filter((it) => it.id === id)
          .reduce((n, it) => n + it.count, 0) < count
      )
        return (
          "Không đủ " +
          (cfg.items.find((it) => it.id === id)?.name || "vật phẩm") +
          "."
        );
    for (const [id, count] of need) {
      let left = count;
      for (const it of slots)
        if (it.id === id) {
          const n = Math.min(left, it.count);
          it.count -= n;
          left -= n;
        }
    }
    if (r.inventory) r.inventory.slots = slots.filter((it) => it.count > 0);
    return null;
  }

  function changed(ws) {
    save();
    state(ws);
    onChange(ws);
  }

  function upgrade(ws, d) {
    const r = ws.role;
    if (d.level >= cfg.top) return refuse(ws, ACT.Upgrade, "Đan Điền đã đạt cấp cao nhất.");
    if ((r.level || 0) < cfg.minLevel)
      return refuse(ws, ACT.Upgrade, "Cần đạt cấp " + cfg.minLevel + " mới tu luyện được Đan Điền.");
    const row = cfg.levels[d.level];
    const error = consume(r, [[row.itemId, row.itemCount]]);
    if (error) return refuse(ws, ACT.Upgrade, error);
    d.nextActionAt = now() + 500;
    const chance = Math.min(
      10000,
      row.rate + Math.floor((d.lucky * (10000 - row.rate)) / row.luckyMax),
    );
    if (d.lucky >= row.luckyMax || random() * 10000 < chance) {
      d.level++;
      d.lucky = 0;
      result(ws, ACT.Upgrade, STATUS.OK, d.level);
    } else {
      d.lucky = Math.min(row.luckyMax, d.lucky + cfg.luckyPerFail);
      result(ws, ACT.Upgrade, STATUS.Fail, d.level, d.lucky);
    }
    changed(ws);
    return true;
  }

  function learn(ws, d, skillId) {
    const r = ws.role,
      i = learnable.findIndex((s) => s.id === skillId);
    if (i < 0) return refuse(ws, ACT.Learn, "Võ học Đan Điền không hợp lệ.");
    const skill = learnable[i];
    if (learned(d, i)) return refuse(ws, ACT.Learn, "Đã học võ học này rồi.");
    if (d.level < skill.level)
      return refuse(
        ws,
        ACT.Learn,
        "Cần Đan Điền cấp " + skill.level + " mới học được " + skill.name + ".",
      );
    const needLevel = definitions.find((s) => s.id === skillId)?.needLevel || 0;
    if ((r.level || 0) < needLevel)
      return refuse(ws, ACT.Learn, "Cần đạt cấp " + needLevel + " mới học được võ học này.");
    const error = consume(r, [[cfg.itemPill, 1]]);
    if (error) return refuse(ws, ACT.Learn, error);
    d.learned |= 1 << i;
    learnSkill(ws, skill.id);
    d.nextActionAt = now() + 500;
    result(ws, ACT.Learn, STATUS.OK, skill.id);
    changed(ws);
    return true;
  }

  function handle(ws, id, b) {
    if (id === C_OPEN) {
      if (b.length !== 5) throw Error("dantian open length");
      if (b[0] !== SYSTEM) return false;
      init(ws.role);
      config(ws);
      state(ws);
      return true;
    }
    if (id !== C_ACT) return false;
    if (b.length !== 5) throw Error("dantian action length");
    if (!ws.ready) return true;
    const d = init(ws.role),
      act = b[0],
      value = b.readInt32BE(1);
    if (act === ACT.Panel) {
      state(ws);
      return true;
    }
    if (now() < d.nextActionAt)
      return refuse(ws, act, "Đợi thao tác Đan Điền trước hoàn tất.");
    if (act === ACT.Upgrade) return upgrade(ws, d);
    if (act === ACT.Learn) return learn(ws, d, value);
    // `Book` is declared in the client's action enum but never sent by this build; learning always
    // costs one Đan Điền Võ Học Đơn and no bí kíp.
    if (act === ACT.Book)
      return refuse(ws, act, "Học bằng bí kíp chưa mở, hãy dùng Đan Điền Võ Học Đơn.");
    return refuse(ws, act, "Thao tác Đan Điền không hợp lệ.");
  }

  return {
    init,
    add,
    tiers,
    handle,
    state,
    config,
    skills: () => learnable.map((s) => ({ ...s })),
    login: (ws) => state(ws),
  };
};
module.exports.init = init;
module.exports.add = add;
module.exports.tiers = tiers;
module.exports.learnable = learnable;
module.exports.groups = { schoolSkills, gangsterSkills, otherSkills };
module.exports.packets = {
  SYSTEM,
  C_OPEN,
  C_ACT,
  S_CONFIG,
  S_STATE,
  S_RESULT,
  ACT,
  STATUS,
  sizes: { [C_OPEN]: 5, [C_ACT]: 5 },
};
