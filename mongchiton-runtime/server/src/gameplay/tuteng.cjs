// Đồ Đằng (Thẻ thay đổi thuộc tính Đồ Đằng / totem warpaint swap card).
// Wire layout read out of the original client, build 7c1bebf98598: the outbound/inbound
// opcode tables (`v_`, `sk`) and the two readers (`RG`, `BG`) are inline in main.js, the
// per-item storage (`cvType` / `cvVal`) is in the ItemStore reader in chunk-LTSCT4IL.
// See docs/PROTOCOL-DO-DANG.md.
const data = require("../../../resolved-data/client-data/tuteng.json");
const text = data.text || {};
const defs = require("./inventory.cjs").itemDefinitions;

// Client opcodes. C = client -> server, S = server -> client.
const C_INFO = 1123; // v_.Info   0x463
const C_USE = 1124; // v_.Use    0x464
const S_OPEN = 1125; // sk.Open   0x465
const S_INFO = 1126; // sk.Info   0x466
const S_RESULT = 1127; // sk.Result 0x467

// `ik` in main.js: the four warpaints, in client order.
const KINDS = [1, 2, 3, 4];
const KIND_KEYS = {
  1: "#青龙战纹",
  2: "#朱雀战纹",
  3: "#白虎战纹",
  4: "#玄武战纹",
};
const FALLBACK_NAMES = {
  1: "Thanh Long Chiến",
  2: "Chu Tước Chiến",
  3: "Bạch Hổ Chiến",
  4: "Huyền Vũ Chiến",
};
const GUIDE_KEY =
  "TutengShuxingTihuankaPanel#玩家装备图腾属性达到梦幻满值忽视防御最高伤害反弹伤害减免攻击";
// The panel's own guide line is the only captured source for the per-warpaint caps:
// "(Bỏ qua phòng thủ 5%, phản đòn 4%, giảm đòn 4%, tăng tấn công 5%)", listed in the order
// the Chinese key spells out: ignore defence, reflect, reduction, attack.
const CAP_ORDER = [3, 2, 4, 1];
function readCaps() {
  const found = String(text[GUIDE_KEY] || "").match(/\d+(?=\s*%)/g) || [];
  const out = {};
  CAP_ORDER.forEach((kind, i) => {
    const v = Number.parseInt(found[i], 10);
    if (Number.isInteger(v) && v > 0) out[kind] = v;
  });
  return out;
}
const CAPS = readCaps();

const name = (kind) =>
  text[KIND_KEYS[kind]] || FALLBACK_NAMES[kind] || "Chiến Văn";
const cap = (kind) => CAPS[kind] || 0;
// `cvType` is the low six bits of the flag byte; 0x80 / 0x40 are chiến hồn and gem lock.
const attribute = (it) =>
  it ? { kind: (it.cvType || 0) & 0x3f, value: it.cvVal || 0 } : { kind: 0, value: 0 };
const maxed = (it) => {
  const a = attribute(it);
  return a.kind > 0 && cap(a.kind) > 0 && a.value >= cap(a.kind);
};
function wearable(it) {
  const d = defs.find((d) => d.id === it?.id);
  return !!d && d.kind === 2 && d.position > 0 && d.position < 21;
}
// Local balance: the original stacking rules for several worn warpaints were not captured,
// so the four percentages are simply summed over the worn gear.
function bonuses(r) {
  const out = { attackPct: 0, reflectPct: 0, ignoreDefPct: 0, reducePct: 0 };
  const keys = { 1: "attackPct", 2: "reflectPct", 3: "ignoreDefPct", 4: "reducePct" };
  for (const it of r?.inventory?.slots || []) {
    if (it.slot >= 100) continue;
    const a = attribute(it);
    if (keys[a.kind]) out[keys[a.kind]] += Math.max(0, Math.min(cap(a.kind), a.value));
  }
  return out;
}

module.exports = function createTuteng({
  send,
  save,
  inventory,
  // The item id of the replacement card is not in any captured table, so it stays a dep.
  // With 0 the local server performs the swap without consuming anything (local balance).
  cardItemId = 0,
}) {
  const notice = (ws, s) => send(ws, 112, (w) => w.u8(1).str(s));
  const bag = (r) => r.inventory?.slots || [];
  const slotOf = (r, slot) =>
    slot >= 100 ? bag(r).find((it) => it.slot === slot) : undefined;

  function open(ws) {
    send(ws, S_OPEN, () => {});
  }
  function info(ws, slot, ok, kind) {
    send(ws, S_INFO, (w) => w.u8(ok ? 1 : 0).i16(slot).u8(kind || 0));
  }
  function result(ws, slot, ok) {
    send(ws, S_RESULT, (w) => w.u8(ok ? 1 : 0).i16(slot));
  }
  function consumeCard(r) {
    if (!cardItemId) return null;
    const it = bag(r).find((it) => it.id === cardItemId && it.count > 0);
    if (!it) return "Không có " + (text["#图腾属性替换卡"] || "Thẻ Đồ Đằng") + ".";
    it.count--;
    r.inventory.slots = bag(r).filter((v) => v.count > 0);
    return null;
  }
  function swap(ws, slot, kind) {
    const r = ws.role,
      it = slotOf(r, slot);
    if (!it || !wearable(it)) return text["#请放入装备"] || "Bỏ trang bị vào";
    if (!KINDS.includes(kind)) return "Chiến Văn không hợp lệ.";
    const a = attribute(it);
    if (a.kind === 0) return "Trang bị chưa có thuộc tính Đồ Đằng.";
    if (a.kind === kind)
      return text["#请替换其他属性战纹！"] || "Đổi Chiến văn thuộc tính khác!";
    if (!maxed(it))
      return (
        "Thuộc tính " +
        name(a.kind) +
        " chưa đạt tối đa (" +
        cap(a.kind) +
        "%), chưa thể dùng thẻ."
      );
    const err = consumeCard(r);
    if (err) return err;
    // Local balance: the swap keeps the attribute at the new warpaint's captured cap,
    // because the card is only usable on an already maxed attribute.
    it.cvType = kind;
    it.cvVal = cap(kind);
    save();
    inventory?.snapshot?.(ws);
    inventory?.body?.(ws);
    return null;
  }
  function handle(ws, id, b) {
    if (id !== C_INFO && id !== C_USE) return false;
    if (b.length !== (id === C_INFO ? 2 : 3)) throw Error("tuteng packet length");
    if (!ws.ready) return true;
    const slot = b.readInt16BE(0);
    if (id === C_INFO) {
      const it = slotOf(ws.role, slot);
      if (!it || !wearable(it)) {
        info(ws, slot, false, 0);
        notice(ws, text["#请放入装备"] || "Bỏ trang bị vào");
        return true;
      }
      info(ws, slot, true, attribute(it).kind);
      return true;
    }
    const err = swap(ws, slot, b[2]);
    if (err) {
      notice(ws, err);
      result(ws, slot, false);
      return true;
    }
    // The client answers an ok result by re-asking for the slot, which reloads the panel.
    result(ws, slot, true);
    return true;
  }
  return {
    handle,
    open,
    info,
    attribute,
    bonuses,
    caps: () => ({ ...CAPS }),
    name,
    maxed,
    // Equipment engraving (the system that creates the attribute) lives in the original
    // equip module, packets 700/707/708; it is not implemented here. This is the hook an
    // engrave implementation or an admin edit uses to write the attribute.
    set(it, kind, value) {
      if (!KINDS.includes(kind)) return "Chiến Văn không hợp lệ.";
      const v = Math.max(1, Math.min(cap(kind), Math.floor(value || cap(kind))));
      it.cvType = kind;
      it.cvVal = v;
      return null;
    },
    clear(it) {
      delete it.cvType;
      delete it.cvVal;
    },
    use(ws, item) {
      if (!cardItemId || item.id !== cardItemId) return false;
      open(ws);
      return true;
    },
    login(ws) {
      void ws;
    },
  };
};
module.exports.attribute = attribute;
module.exports.bonuses = bonuses;
module.exports.caps = () => ({ ...CAPS });
module.exports.packets = {
  C_INFO,
  C_USE,
  S_OPEN,
  S_INFO,
  S_RESULT,
  sizes: { [C_INFO]: 2, [C_USE]: 3 },
};
