// Thẻ may mắn / "Bùa May Mắn" (属性打造卡, the attribute-forging card).
//
// IMPORTANT: despite the data file being named luckycard.json, in build 7c1bebf98598 this is NOT a
// lucky-draw / gacha system. The decoded `{name:"luckycard"}` store in src/main.js drives one panel
// (ShuxingDazaokaPanel, title "属性打造卡"), whose only job is to take ONE piece of equipment and,
// per its own help text, "nâng cấp trang bị 5 dòng thuộc tính giống nhau lên 6 dòng thuộc tính giống
// nhau" — turn equipment with five identical 附加属性 (extra-attribute lines) into six. There are no
// draws, no reward table and no item ids in luckycard.json. See docs/PROTOCOL-THE-MAY-MAN.md.
//
// Wire layout read out of the original client: C 1105 (0x451), S 1106 (0x452) open, S 1107 (0x453)
// result (reader `OG`). All big-endian.
//
// SUBSTRATE NOTE: this server does not model equipment 附加属性 (extra attributes). The shared item
// record (gameplay/economy-wire.cjs writeRecord, gameplay/inventory.cjs snapshot) always writes
// empty stars/opts — every instance has zero extra-attribute lines. So the forge's real effect (5
// identical lines → 6) has nothing to act on. The protocol is served faithfully: the panel opens,
// the forge is validated against the real "five identical lines" rule, and because no instance can
// satisfy it the server answers with a result and a Vietnamese notice saying so. Nothing is invented.
const data = require("../../../resolved-data/client-data/luckycard.json");
const T = (k) => data.text?.[k] || "";

// Client opcodes.
const C_FORGE = 1105; // 0x451 i32 id, i16 slot
const S_OPEN = 1106; // 0x452 (empty) — server tells the client to open the panel
const S_RESULT = 1107; // 0x453 u8 ok, i16 slot

// How many identical extra-attribute lines the card requires, and the target.
const NEED_LINES = 5;
const TARGET_LINES = 6;

// The per-instance extra-attribute lines of an item, if this server ever models them. Today the
// item record carries none (opts is always empty), so this is [] for every instance.
function optLines(it) {
  return Array.isArray(it?.opts) ? it.opts : [];
}
// True when the item has NEED_LINES identical lines (the card's precondition).
function forgeable(it) {
  const opts = optLines(it);
  if (opts.length < NEED_LINES) return false;
  const counts = new Map();
  for (const o of opts) counts.set(o, (counts.get(o) || 0) + 1);
  return [...counts.values()].some((n) => n >= NEED_LINES);
}

module.exports = function createLuckycard({ send, save, inventory, onChange = () => {} }) {
  const notice = (ws, s) => { if (s) send(ws, 112, (w) => w.u8(1).str(s)); };
  const defs = () => require("./inventory.cjs").itemDefinitions;
  const defOf = (id) => defs().find((d) => d.id === id);
  const slotItem = (r, slot) => (r.inventory?.slots || []).find((it) => it.slot === slot && slot >= 100);

  function result(ws, ok, slot) {
    send(ws, S_RESULT, (w) => w.u8(ok ? 1 : 0).i16(slot | 0));
  }

  function forge(ws, id, slot) {
    const r = ws.role;
    const it = slotItem(r, slot);
    const d = it ? defOf(it.id) : null;
    if (!it || it.id !== id || !d) { notice(ws, T("#请放入装备") || "Bỏ trang bị vào."); return result(ws, false, slot); }
    if (d.kind !== 2) { notice(ws, T("#您所放入的物品类型不是装备") || "Vật phẩm bỏ vào không phải trang bị."); return result(ws, false, slot); }
    if (!forgeable(it)) {
      // The real precondition cannot be met: this server models no 附加属性 lines.
      notice(ws, "Server local chưa có hệ thống dòng thuộc tính phụ (附加属性), chưa thể dùng Bùa May Mắn để đập " + TARGET_LINES + " dòng.");
      return result(ws, false, slot);
    }
    // Reachable only once a future build gives equipment extra-attribute lines.
    const opts = optLines(it);
    const counts = new Map();
    for (const o of opts) counts.set(o, (counts.get(o) || 0) + 1);
    const line = [...counts.entries()].find(([, n]) => n >= NEED_LINES)[0];
    it.opts = [...opts.filter((o) => o !== line).slice(0, TARGET_LINES - 1), line, line];
    while (it.opts.length < TARGET_LINES) it.opts.push(line);
    it.opts = it.opts.slice(0, TARGET_LINES);
    save();
    inventory?.snapshot?.(ws);
    onChange(ws);
    notice(ws, T("#装备属性打造成功") || "Nâng cấp thành công thuộc tính trang bị.");
    result(ws, true, slot);
  }

  function handle(ws, id, b) {
    if (id !== C_FORGE) return false;
    if (b.length !== 6) throw Error("luckycard packet length");
    if (!ws.ready) return true;
    forge(ws, b.readInt32BE(0), b.readInt16BE(4));
    return true;
  }

  return {
    handle,
    forgeable,
    // Opens the ShuxingDazaoka panel on the client (what using a 属性打造卡 item would trigger).
    open(ws) { send(ws, S_OPEN, (w) => w); },
    login: () => {},
  };
};
module.exports.forgeable = forgeable;
module.exports.packets = {
  C_FORGE, S_OPEN, S_RESULT, NEED_LINES, TARGET_LINES,
  sizes: { [C_FORGE]: 6 },
};
