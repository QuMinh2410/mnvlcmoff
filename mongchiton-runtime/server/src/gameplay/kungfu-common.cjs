// Shared pieces of the "Công pháp" panel's Dịch Cân Kinh (dck.cjs) and Giáng Long Thập Bát Chưởng
// (gl18.cjs) tabs. Độc Cô Cửu Kiếm (dugu.cjs) predates this file and keeps its own copies.
// Wire constants are read out of the original client, build 7c1bebf98598 (chunk-TT4VHDC7: the
// opcode tables `L`/`gt`, the status constants H/P/V, the readers mt/xt/yt/vt); see
// docs/PROTOCOL-DOC-CO.md.
const data = require("../../../resolved-data/client-data/kungfu.json");
const rules = require("../../data/kungfu-rules.json");

const S_RESULT = 773; // gt.Result 0x305, shared by all three tabs
const S_LOOK = 774; // gt.Look   0x306
const C_GM = 775; // L.GM      0x307, the original server's dev op: `u8 manual · u8 grade`
const OP_LEARN = 1; // `$`, the only op a kungfu Result carries
const STATUS = { FAIL: 0, OK: 1, REFUSED: 2 }; // H / P / V
const MIX_SLOTS = 4; // `X`, the number of i32 mix fields in Gl18State and Look

const items = data.items || [];
const itemName = (id) => items.find((it) => it.id === id)?.name || "vật phẩm";
// Bag slots only (slot >= 100); worn gear sits below 100, as in inventory.cjs and weapon.cjs.
const bag = (r) => (r.inventory?.slots || []).filter((it) => (it.slot || 0) >= 100);
const count = (r, id) =>
  id ? bag(r).reduce((n, it) => (it.id === id ? n + (it.count || 0) : n), 0) : 0;
// All or nothing: returns a Vietnamese reason and spends nothing, or spends and returns null.
function take(r, needed) {
  for (const [id, n] of needed) if (count(r, id) < n) return "Không đủ " + itemName(id) + ".";
  for (const [id, n] of needed) {
    let left = n;
    for (const it of bag(r))
      if (it.id === id && left > 0) {
        const used = Math.min(left, it.count || 0);
        it.count -= used;
        left -= used;
      }
  }
  if (r.inventory) r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
  return null;
}
// Grants a skill the tab unlocks, or keeps the one already learned.
function grantSkill(r, id, level = 1) {
  r.known ||= {};
  if (r.known[id]) return false;
  r.known[id] = { level, slot: 0 };
  return true;
}

module.exports = {
  data,
  rules,
  items,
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
};
