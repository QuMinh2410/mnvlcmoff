// Rèn trang bị — the equipment-upgrade systems the mirrored client (build 7c1bebf98598) drives:
//   • Cường hóa  (strengthen,  op 1,  C701)  → the instance `stars` array
//   • Tẩy luyện  (reroll opts, op 3,  C703 + Agree C708)
//   • Khảm ngọc  (gem inlay/remove, C710/C711) → the instance `gems` array
//   • Thiên sinh (innate,      op 15, C704)  → the instance `innate` byte
//   • Thăng cấp  (ascend,      op 17, C717)  → the instance `ascend` byte
//
// All of these share the equip packet family that chunk-XO7GRDPU.js defines and that the Đồ Đằng
// engrave (tuteng.cjs, op 14) already uses. The mirror panels that send them are m-cuong-hoa
// (strengthen/reroll/innate/ascend), m-da-quy (gems). Packet ids, op numbers, material ids and the
// wire bodies are decoded in docs/PROTOCOL-REN-TRANG-BI.md; the item instance record (`I` reader,
// chunk-LTSCT4IL) carries stars/opts/gems/innate/ascend as variable-length blocks that
// inventory.cjs `writeInstanceTail` now emits. Balance lives in server/data/equip-upgrade.json and
// is LOCAL (the original formulas are server-side and were not captured).
const cfg = require("../../data/equip-upgrade.json");
const defsList = require("./inventory.cjs").itemDefinitions;
const defsById = new Map(defsList.map((d) => [d.id, d]));

// Equip packet family (chunk-XO7GRDPU `e`), shared with tuteng.cjs (engrave op 14).
const C_INFO = 700;       // u8 op · i16 slot · i32 extra
const C_STRENGTHEN = 701; // i16 slot · i32 material · u8 extra(lucky count)
const C_REROLL = 703;     // i16 slot · i32 material · u8 extra
const C_INNATE = 704;     // i16 slot · i32 material · u8 extra
const C_AGREE = 708;      // u8 op · i16 slot · u8 yes
const C_GEM_INLAY = 710;  // i16 slot · i32 gemId · u8 socket
const C_GEM_REMOVE = 711; // i16 slot · i32 equipId · u8 socket
const C_ASCEND = 717;     // i16 slot · i32 material · u8 extra
const S_INFO = 720;       // u8 op · i16 slot · i32 itemId · i32 rate · i32 cost · i32 material · i32 count · i32 reward · i32 extra
const S_RESULT = 722;     // u8 op · u8 ok · i16 slot
const S_CONFIRM = 723;    // u8 op · i16 slot · old · fresh (each: u8 n · n×(u8 type, i32 val, i32 max))

// op numbers (chunk-XO7GRDPU `r`).
const OP_STRENGTHEN = cfg.strengthen.op;   // 1
const OP_REROLL = cfg.reroll.op;           // 3
const OP_INNATE = cfg.innate.op;           // 15
const OP_ASCEND = cfg.ascend.op;           // 17
const OP_GEM_INLAY = 11;                   // chunk-XO7GRDPU r.GemInlay

const SIZES = {
  [C_STRENGTHEN]: 7, [C_REROLL]: 7, [C_INNATE]: 7,
  [C_GEM_INLAY]: 7, [C_GEM_REMOVE]: 7, [C_ASCEND]: 7,
  // C_INFO (700) and C_AGREE (708) are already registered by the Đồ Đằng block in codec.cjs.
};

// opt / gem attribute type (1-7) -> the stat key this server adds in combat.
const TYPE_STAT = { 1: "atk", 2: "def", 3: "crit", 4: "dodge", 5: "hp", 6: "mp", 7: "pp" };

const clampInt = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(Number(n) || 0)));
const cum = (arr, n) => { let s = 0; for (let i = 0; i < n && i < arr.length; i++) s += arr[i] || 0; return s; };
// Enhancement level is encoded as an array of that many 1-bytes (LOCAL, see the data file comment):
// a client that counts stars and one that sums their values both read the same level.
const starLevel = (it) => (Array.isArray(it?.stars) ? it.stars.length : 0);
const setStarLevel = (it, level) => { if (level > 0) it.stars = Array(level).fill(1); else delete it.stars; };
const gradeOf = (d) => d?.limitGrade || d?.grade || 1;

function wearable(it) {
  const d = defsById.get(it?.id);
  return !!d && d.kind === 2 && d.position > 0 && d.position < 21;
}

// ---- Stat bonuses that reach combat (gameplay.cjs stats() folds these into gear/passive) --------
function starBonus(d, level) {
  const s = cfg.strengthen, out = { atk: 0, def: 0, hp: 0 };
  if (level <= 0) return out;
  out.hp = cum(s.hpInc, level);
  if ((d.attack || 0) > 0) out.atk = cum(s.atkInc, level);
  if ((d.defence || 0) > 0) out.def = cum(s.defInc, level);
  // Accessories with neither attack nor defence still gain the HP track.
  return out;
}
function innateBonus(level) {
  const n = cfg.innate;
  return { crit: cum(n.critInc, level), dodge: cum(n.dodgeInc, level), hp: cum(n.hpInc, level) };
}
function ascendBonus(level) {
  const a = cfg.ascend;
  return { atk: cum(a.atkInc, level), def: cum(a.defInc, level), hp: cum(a.hpInc, level) };
}
function bonuses(role) {
  const out = { atk: 0, def: 0, hp: 0, crit: 0, dodge: 0, mp: 0, pp: 0 };
  const add = (type, val) => { const k = TYPE_STAT[type]; if (k) out[k] += Math.max(0, val || 0); };
  for (const it of role?.inventory?.slots || []) {
    if (it.slot >= 100) continue; // worn gear only
    const d = defsById.get(it.id);
    if (!d || d.kind !== 2) continue;
    const lv = Math.min(starLevel(it), cfg.strengthen.maxLevel);
    if (lv > 0) { const g = starBonus(d, lv); out.atk += g.atk; out.def += g.def; out.hp += g.hp; }
    for (const o of it.opts || []) add(o.type, o.val);
    for (const g of it.gems || []) add(g.type, g.val);
    const inn = Math.min(it.innate || 0, cfg.innate.maxLevel);
    if (inn > 0) { const g = innateBonus(inn); out.crit += g.crit; out.dodge += g.dodge; out.hp += g.hp; }
    const asc = Math.min(it.ascend || 0, cfg.ascend.maxLevel);
    if (asc > 0) { const g = ascendBonus(asc); out.atk += g.atk; out.def += g.def; out.hp += g.hp; }
  }
  return out;
}

// ---- Pure helpers an admin edit (and these flows) write through ---------------------------------
function setStars(it, level) {
  if (!wearable(it)) return "Vật phẩm không phải trang bị nhân vật.";
  setStarLevel(it, clampInt(level, 0, cfg.strengthen.maxLevel));
  return null;
}
function setInnate(it, level) {
  if (!wearable(it)) return "Vật phẩm không phải trang bị nhân vật.";
  const v = clampInt(level, 0, cfg.innate.maxLevel);
  if (v > 0) it.innate = v; else delete it.innate;
  return null;
}
function setAscend(it, level) {
  if (!wearable(it)) return "Vật phẩm không phải trang bị nhân vật.";
  const v = clampInt(level, 0, cfg.ascend.maxLevel);
  if (v > 0) it.ascend = v; else delete it.ascend;
  return null;
}
function setOpts(it, lines) {
  if (!wearable(it)) return "Vật phẩm không phải trang bị nhân vật.";
  if (!Array.isArray(lines)) return "Danh sách thuộc tính không hợp lệ.";
  if (lines.length > 8) return "Tối đa 8 dòng thuộc tính.";
  const out = [];
  for (const l of lines) {
    const type = clampInt(l?.type, 1, 7);
    if (!TYPE_STAT[type]) return "Loại thuộc tính không hợp lệ (1-7).";
    out.push({ type, val: clampInt(l?.val, 0, 1_000_000) });
  }
  if (out.length) it.opts = out; else delete it.opts;
  return null;
}
function setGems(it, gems) {
  if (!wearable(it)) return "Vật phẩm không phải trang bị nhân vật.";
  if (!Array.isArray(gems)) return "Danh sách đá quý không hợp lệ.";
  if (gems.length > cfg.gems.maxSockets) return `Tối đa ${cfg.gems.maxSockets} đá quý.`;
  const out = [];
  for (const g of gems) {
    const id = clampInt(g?.id ?? g, 1, 2 ** 31 - 1);
    const info = cfg.gems.catalog[id];
    if (!info) return `Không phải đá quý khảm được (ví dụ 6101-6106).`;
    out.push({ id, type: info.type, val: info.val });
  }
  if (out.length) it.gems = out; else delete it.gems;
  return null;
}

module.exports = function createEquipUpgrade({
  send, save, inventory, self, sheet, resources, random = Math.random,
}) {
  const notice = (ws, s) => send(ws, 112, (w) => w.u8(1).str(s));
  const bag = (r) => r.inventory?.slots || [];
  const itemAt = (r, slot) => bag(r).find((it) => it.slot === slot);
  const bagCount = (r, id) => bag(r).filter((it) => it.slot >= 100 && it.id === id).reduce((n, it) => n + (it.count || 0), 0);
  function spend(r, id, count) {
    let left = count;
    for (const it of bag(r)) { if (it.slot < 100 || it.id !== id || left <= 0) continue; const n = Math.min(it.count, left); it.count -= n; left -= n; }
    r.inventory.slots = bag(r).filter((it) => it.count > 0);
    return left === 0;
  }
  const refresh = (ws) => { inventory?.snapshot?.(ws); inventory?.body?.(ws); self?.(ws); sheet?.(ws); resources?.(ws); };
  const result = (ws, op, ok, slot) => send(ws, S_RESULT, (w) => w.u8(op).u8(ok ? 1 : 0).i16(slot));

  // ---- S720 Info: what the panel shows for the loaded item -------------------------------------
  function infoFor(it, op) {
    const d = it && defsById.get(it.id);
    if (op === OP_STRENGTHEN) {
      const s = cfg.strengthen, lv = Math.min(starLevel(it), s.maxLevel);
      const max = lv >= s.maxLevel;
      return { rate: max ? 0 : s.rate[lv], cost: max ? 0 : s.copper[lv], material: s.material, count: max ? 0 : s.materialCount[lv], extra: lv };
    }
    if (op === OP_REROLL) {
      return { rate: 10000, cost: cfg.reroll.copper, material: cfg.reroll.material, count: cfg.reroll.materialCount, extra: (it?.opts || []).length };
    }
    if (op === OP_INNATE) {
      const n = cfg.innate, lv = Math.min(it?.innate || 0, n.maxLevel), max = lv >= n.maxLevel;
      return { rate: max ? 0 : n.rate[lv], cost: max ? 0 : n.copper[lv], material: n.material, count: max ? 0 : n.materialCount[lv], extra: lv };
    }
    if (op === OP_ASCEND) {
      const a = cfg.ascend, lv = Math.min(it?.ascend || 0, a.maxLevel), max = lv >= a.maxLevel;
      return { rate: max ? 0 : a.rate[lv], cost: max ? 0 : a.copper[lv], material: a.material, count: max ? 0 : a.materialCount[lv], extra: lv };
    }
    if (op === OP_GEM_INLAY) {
      return { rate: 10000, cost: 0, material: 0, count: 0, extra: (it?.gems || []).length };
    }
    void d; return null;
  }
  function sendInfo(ws, slot, op) {
    const it = itemAt(ws.role, slot), info = infoFor(it, op);
    if (!info) return;
    send(ws, S_INFO, (w) => w.u8(op).i16(slot).i32(it && wearable(it) ? it.id : 0)
      .i32(info.rate).i32(info.cost).i32(info.material).i32(info.count).i32(0).i32(info.extra));
  }

  // ---- A levelled upgrade (strengthen / innate / ascend) --------------------------------------
  function levelled(ws, slot, op, spec, luckyCount) {
    const r = ws.role, it = itemAt(r, slot);
    if (!it || !wearable(it)) { notice(ws, cfg._putText || "Hãy bỏ trang bị vào ô."); return false; }
    const cur = op === OP_STRENGTHEN ? starLevel(it) : op === OP_INNATE ? (it.innate || 0) : (it.ascend || 0);
    if (cur >= spec.maxLevel) { notice(ws, "Trang bị đã đạt cấp tối đa."); return false; }
    const need = spec.materialCount[cur], copper = spec.copper[cur];
    if (bagCount(r, spec.material) < need) { notice(ws, `Không đủ ${spec.materialName} (cần ${need}).`); return false; }
    if ((r.copper || 0) < copper) { notice(ws, `Không đủ đồng (cần ${copper.toLocaleString("vi-VN")}).`); return false; }
    // Đá May Mắn (strengthen only) raises the success rate.
    let lucky = 0, rate = spec.rate[cur];
    if (op === OP_STRENGTHEN && luckyCount > 0) {
      lucky = Math.min(luckyCount, cfg.strengthen.luckyMax, bagCount(r, cfg.strengthen.luckyItem));
      rate = Math.min(10000, rate + lucky * cfg.strengthen.luckyBoost);
    }
    r.copper -= copper;
    spend(r, spec.material, need);
    if (lucky > 0) spend(r, cfg.strengthen.luckyItem, lucky);
    const ok = Math.floor(random() * 10000) < rate;
    if (ok) {
      if (op === OP_STRENGTHEN) setStarLevel(it, cur + 1);
      else if (op === OP_INNATE) it.innate = cur + 1;
      else it.ascend = cur + 1;
      notice(ws, upgradeName(op) + " thành công: " + (cur + 1) + ".");
    } else if (op === OP_STRENGTHEN && cur >= cfg.strengthen.safeLevel) {
      // High-level failure: a Hồn Phù holds the level, otherwise it drops one.
      if (bagCount(r, cfg.strengthen.protectItem) > 0) { spend(r, cfg.strengthen.protectItem, 1); notice(ws, `${upgradeName(op)} thất bại; ${cfg.strengthen.protectName} giữ nguyên cấp ${cur}.`); }
      else { setStarLevel(it, cur - 1); notice(ws, `${upgradeName(op)} thất bại, tụt xuống cấp ${cur - 1}.`); }
    } else {
      notice(ws, upgradeName(op) + " thất bại, giữ nguyên cấp.");
    }
    save();
    refresh(ws);
    result(ws, op, ok, slot);
    sendInfo(ws, slot, op);
    return true;
  }
  const upgradeName = (op) => op === OP_STRENGTHEN ? "Cường hóa" : op === OP_INNATE ? "Thiên sinh" : op === OP_ASCEND ? "Thăng cấp" : "Nâng cấp";

  // ---- Tẩy luyện (reroll opts): roll -> S723 Confirm -> C708 Agree ------------------------------
  function rollOpts(d) {
    const rr = cfg.reroll, grade = gradeOf(d), scale = 1 + grade * rr.gradeScale;
    const n = rr.lines.min + Math.floor(random() * (rr.lines.max - rr.lines.min + 1));
    const types = rr.types.slice(), out = [];
    for (let i = 0; i < n && types.length; i++) {
      const type = types.splice(Math.floor(random() * types.length), 1)[0];
      const [lo, hi] = rr.valueByType[type] || [1, 1];
      out.push({ type, val: Math.max(1, Math.round((lo + random() * (hi - lo)) * scale)) });
    }
    return out;
  }
  function optMax(type) {
    const rr = cfg.reroll, [, hi] = rr.valueByType[type] || [1, 1];
    return Math.round(hi * (1 + rr.gradeScale));
  }
  function confirm(ws, slot, oldOpts, newOpts) {
    const list = (w, opts) => { w.u8(opts.length); for (const o of opts) w.u8(o.type).i32(o.val).i32(optMax(o.type)); };
    send(ws, S_CONFIRM, (w) => { w.u8(OP_REROLL).i16(slot); list(w, oldOpts); list(w, newOpts); });
  }
  function reroll(ws, slot) {
    const r = ws.role, it = itemAt(r, slot);
    ws.equipReroll = null;
    if (!it || !wearable(it)) { notice(ws, "Hãy bỏ trang bị vào ô."); result(ws, OP_REROLL, 0, slot); return; }
    const rr = cfg.reroll;
    if (bagCount(r, rr.material) < rr.materialCount) { notice(ws, `Không đủ ${rr.materialName} (cần ${rr.materialCount}).`); result(ws, OP_REROLL, 0, slot); return; }
    if ((r.copper || 0) < rr.copper) { notice(ws, `Không đủ đồng (cần ${rr.copper.toLocaleString("vi-VN")}).`); result(ws, OP_REROLL, 0, slot); return; }
    r.copper -= rr.copper;
    spend(r, rr.material, rr.materialCount);
    const fresh = rollOpts(defsById.get(it.id));
    ws.equipReroll = { slot, id: it.id, opts: fresh };
    save();
    confirm(ws, slot, it.opts || [], fresh);
  }
  function agree(ws, slot, yes) {
    const p = ws.equipReroll;
    ws.equipReroll = null;
    const it = itemAt(ws.role, slot);
    let applied = false;
    if (p && p.slot === slot && it && it.id === p.id && wearable(it)) {
      if (yes) { it.opts = p.opts; applied = true; notice(ws, "Tẩy luyện thành công, đã đổi thuộc tính mới."); }
      else notice(ws, "Giữ lại thuộc tính cũ.");
      save();
      refresh(ws);
    }
    result(ws, OP_REROLL, applied ? 1 : 0, slot);
    sendInfo(ws, slot, OP_REROLL);
  }

  // ---- Khảm ngọc (gem inlay / remove) ----------------------------------------------------------
  function gemInlay(ws, slot, gemId, socket) {
    const r = ws.role, it = itemAt(r, slot);
    if (!it || !wearable(it)) { notice(ws, "Hãy bỏ trang bị vào ô."); result(ws, OP_GEM_INLAY, 0, slot); return; }
    const info = cfg.gems.catalog[gemId];
    if (!info) { notice(ws, "Vật phẩm này không phải đá quý khảm được."); result(ws, OP_GEM_INLAY, 0, slot); return; }
    it.gems ||= [];
    if (it.gems.length >= cfg.gems.maxSockets) { notice(ws, `Trang bị đã khảm đủ ${cfg.gems.maxSockets} ô.`); result(ws, OP_GEM_INLAY, 0, slot); return; }
    if (!spend(r, gemId, 1)) { notice(ws, "Không có đá quý này trong túi."); result(ws, OP_GEM_INLAY, 0, slot); return; }
    void socket; // the gem fills the next free socket (LOCAL); the client re-reads the record
    it.gems.push({ id: gemId, type: info.type, val: info.val });
    save();
    refresh(ws);
    result(ws, OP_GEM_INLAY, 1, slot);
    notice(ws, `Đã khảm ${info.name}.`);
  }
  function gemRemove(ws, slot, socket) {
    const r = ws.role, it = itemAt(r, slot);
    if (!it || !wearable(it) || !Array.isArray(it.gems) || socket < 0 || socket >= it.gems.length) { result(ws, OP_GEM_INLAY, 0, slot); return; }
    const [gem] = it.gems.splice(socket, 1);
    if (!it.gems.length) delete it.gems;
    // Removal returns the gem to the bag (LOCAL; the panel text says it costs nothing).
    inventory?.grant?.(r, gem.id, 1);
    save();
    refresh(ws);
    result(ws, OP_GEM_INLAY, 1, slot);
    notice(ws, "Đã tháo đá quý về túi.");
  }

  function handle(ws, id, b) {
    if (id === C_INFO) {
      if (b.length !== 7) throw Error("equip info length");
      const op = b[0];
      if (![OP_STRENGTHEN, OP_REROLL, OP_INNATE, OP_ASCEND, OP_GEM_INLAY].includes(op)) return false;
      if (ws.ready) sendInfo(ws, b.readInt16BE(1), op);
      return true;
    }
    if (id === C_AGREE) {
      if (b.length !== 4) throw Error("equip agree length");
      if (b[0] !== OP_REROLL) return false; // op 14 belongs to tuteng; others unused here
      if (ws.ready) agree(ws, b.readInt16BE(1), b[3] !== 0);
      return true;
    }
    if (![C_STRENGTHEN, C_REROLL, C_INNATE, C_ASCEND, C_GEM_INLAY, C_GEM_REMOVE].includes(id)) return false;
    if (b.length !== 7) throw Error("equip packet length");
    if (!ws.ready) return true;
    const slot = b.readInt16BE(0), extra4 = b.readInt32BE(2), extra1 = b[6];
    if (id === C_STRENGTHEN) levelled(ws, slot, OP_STRENGTHEN, cfg.strengthen, extra1);
    else if (id === C_INNATE) levelled(ws, slot, OP_INNATE, cfg.innate, 0);
    else if (id === C_ASCEND) levelled(ws, slot, OP_ASCEND, cfg.ascend, 0);
    else if (id === C_REROLL) reroll(ws, slot);
    else if (id === C_GEM_INLAY) gemInlay(ws, slot, extra4, extra1);
    else if (id === C_GEM_REMOVE) gemRemove(ws, slot, extra1);
    return true;
  }

  return {
    handle,
    bonuses,
    login(ws) { void ws; }, // the panels are opened by the client; nothing to push at login
    // direct hooks for admin / tests
    setStars, setInnate, setAscend, setOpts, setGems, starLevel,
    costOf: (op, level) => infoFor({ stars: Array(level || 0).fill(1), innate: level || 0, ascend: level || 0 }, op),
  };
};

// Pure exports (admin, tests, codec, docs read the same numbers).
module.exports.bonuses = bonuses;
module.exports.setStars = setStars;
module.exports.setInnate = setInnate;
module.exports.setAscend = setAscend;
module.exports.setOpts = setOpts;
module.exports.setGems = setGems;
module.exports.starLevel = starLevel;
module.exports.starBonus = starBonus;
module.exports.innateBonus = innateBonus;
module.exports.ascendBonus = ascendBonus;
module.exports.TYPE_STAT = TYPE_STAT;
module.exports.wearable = wearable;
module.exports.cfg = cfg;
module.exports.packets = {
  C_INFO, C_STRENGTHEN, C_REROLL, C_INNATE, C_AGREE, C_GEM_INLAY, C_GEM_REMOVE, C_ASCEND,
  S_INFO, S_RESULT, S_CONFIRM,
  OP_STRENGTHEN, OP_REROLL, OP_INNATE, OP_ASCEND, OP_GEM_INLAY,
  sizes: SIZES,
};
