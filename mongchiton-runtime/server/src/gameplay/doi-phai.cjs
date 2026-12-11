// Đổi phái (change sect / môn phái) — ported from newer build 29ee050459b0, module m-doi-phai.
//   Panel + store/packets: src/chunk-G3EORUUW.js (ids read as `var q=0xbcc..T=0xbd2`; readers A/M;
//   socket wiring in the chunk's own feature init `o({name:"partychange",init(z){...}})`).
//   C 0xbcd (3021) PartyChange:       u8 party
//   C 0xbcf (3023) PartyEquipInfo:    i16 slot, i32 id, u8 party
//   C 0xbd1 (3025) PartyEquipChange:  i16 slot, i32 id, u8 party
//   S 0xbcc (3020) PartyChangeOpen:   u8 current, u8 count, count*(u8 party, u8 open)
//   S 0xbce (3022) PartyChangeResult: u8 ok, u8 party        (client: ok=1 -> set current + close panel)
//   S 0xbd0 (3024) PartyEquipInfo:    i16 slot, i32 id, u8 party, i32 next, i32 material, i32 count,
//                                     u32 copper, u16 rate   (rate per-10000; client shows next!=0 only)
//   S 0xbd2 (3026) PartyEquipResult:  u8 ok
// ADD-SAFE: 3020-3026 are a fresh range the mirrored build 7c1bebf98598 never uses, so this handler is
// dormant for the mirror (no Đổi phái panel there; it never sends these and ignores S 3020/3022/3024/3026).
// LOCAL rules (party open-flags, the sect-change token item, equip-conversion cost) live in
// server/data/party-change.json and are marked there. The in-client PartyChangeOpen is pushed when the
// player talks to the Đổi phái NPC; there is no C open packet, so login stays dormant and open(ws) is
// exposed for the NPC hook / admin preview. See docs/PROTOCOL-DOI-PHAI.md.
const rules = require('../../data/party-change.json');
const skills = require('../../data/skills.json');

const C_CHANGE = 0xbcd;       // 3021
const C_EQUIP_INFO = 0xbcf;   // 3023
const C_EQUIP_CHANGE = 0xbd1; // 3025
const S_OPEN = 0xbcc;         // 3020
const S_RESULT = 0xbce;       // 3022
const S_EQUIP_INFO = 0xbd0;   // 3024
const S_EQUIP_RESULT = 0xbd2; // 3026

// Party-specific skill lists, keyed by party, each sorted by (needLevel, mode) so a change can remap
// a learned skill to the target party's skill in the same slot. party 0 skills are shared and untouched.
const PARTY_SKILLS = (() => {
  const byParty = new Map();
  for (const s of skills) {
    if (!s.party) continue;
    if (!byParty.has(s.party)) byParty.set(s.party, []);
    byParty.get(s.party).push(s);
  }
  for (const list of byParty.values())
    list.sort((a, b) => a.needLevel - b.needLevel || a.mode - b.mode);
  return byParty;
})();
const partyRule = (p) => rules.parties.find((r) => r.party === p);
const bag = (r) => (r.inventory?.slots || []).filter((it) => (it.slot || 0) >= 100);
const count = (r, id) =>
  id ? bag(r).reduce((n, it) => (it.id === id ? n + (it.count || 0) : n), 0) : 0;

module.exports = function createDoiPhai({ send, save = () => {}, onChange = () => {} }) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));

  // S 3020: the sect menu. Pushed on NPC interaction / admin preview — never at login (dormant).
  function open(ws) {
    const current = ws.role.party | 0;
    const list = rules.parties;
    send(ws, S_OPEN, (w) => {
      w.u8(current).u8(Math.min(255, list.length));
      for (const p of list) w.u8(p.party).u8(p.open ? 1 : 0);
    });
  }

  // LOCAL skill conversion: move each learned party-skill to the target party's skill in the same
  // (needLevel, mode) slot, keeping its level and hotbar slot. Skills the target party lacks in the
  // catalog (e.g. party 5/6, which this server has no skill set for) are dropped. party-0 skills stay.
  function convertSkills(r, from, to) {
    const src = PARTY_SKILLS.get(from) || [];
    const dst = PARTY_SKILLS.get(to) || [];
    if (!r.known) return;
    for (let i = 0; i < src.length; i++) {
      const owned = r.known[src[i].id];
      if (!owned) continue;
      delete r.known[src[i].id];
      if (dst[i]) r.known[dst[i].id] = { level: owned.level, slot: owned.slot };
    }
  }

  function change(ws, party) {
    const r = ws.role;
    const rule = partyRule(party);
    if (!rule || !rule.open) {
      notice(ws, 'Môn phái này chưa mở.');
      send(ws, S_RESULT, (w) => w.u8(0).u8(r.party | 0));
      return;
    }
    if ((r.party | 0) === party) {
      notice(ws, 'Chú ý: Không thể đổi cùng 1 môn phái.');
      send(ws, S_RESULT, (w) => w.u8(0).u8(party));
      return;
    }
    if (count(r, rules.token) < 1) {
      notice(ws, 'Cần 1 Bùa Đổi Môn Phái để đổi môn phái.');
      send(ws, S_RESULT, (w) => w.u8(0).u8(r.party | 0));
      return;
    }
    // Spend one Bùa Đổi Môn Phái.
    for (const it of bag(r))
      if (it.id === rules.token && it.count > 0) { it.count -= 1; break; }
    if (r.inventory) r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
    const from = r.party | 0;
    r.party = party;
    convertSkills(r, from, party); // level unchanged; skills converted free, per the panel text
    save();
    send(ws, S_RESULT, (w) => w.u8(1).u8(party));
    onChange(ws); // re-push sheet/self so the running client reflects the new party + skills
  }

  // Equipment-sect conversion quote. The cross-party equipment id table is server-authoritative and
  // NOT carried by the client, so there is no faithful `next` to offer: reply next=0 (no conversion
  // available). Fully-decoded wire, deliberate safe no-op. See docs/PROTOCOL-DOI-PHAI.md §left-out.
  function equipInfo(ws, slot, id, party) {
    send(ws, S_EQUIP_INFO, (w) =>
      w.i16(slot).i32(id).u8(party).i32(0).i32(rules.equip.material).i32(0).u32(0).u16(0),
    );
  }
  function equipChange(ws) {
    notice(ws, 'Đổi môn phái cho trang bị chưa khả dụng trên máy chủ này.');
    send(ws, S_EQUIP_RESULT, (w) => w.u8(0));
  }

  function handle(ws, id, b) {
    if (id === C_CHANGE) {
      if (b.length !== 1) throw Error('doiphai change length');
      if (ws.ready) change(ws, b[0]);
      return true;
    }
    if (id === C_EQUIP_INFO || id === C_EQUIP_CHANGE) {
      if (b.length !== 7) throw Error('doiphai equip length');
      if (ws.ready) {
        const slot = b.readInt16BE(0), itemId = b.readInt32BE(2), party = b[6];
        if (id === C_EQUIP_INFO) equipInfo(ws, slot, itemId, party);
        else equipChange(ws);
      }
      return true;
    }
    return false;
  }

  function summary(r) {
    const NAMES = { 1: 'Thiếu Lâm', 2: 'Đào Hoa', 3: 'Cổ Mộ', 4: 'Toàn Chân' };
    return {
      current: r.party | 0,
      currentName: NAMES[r.party | 0] || `Phái ${r.party}`,
      tokens: count(r, rules.token),
      copper: r.copper || 0,
      parties: rules.parties.filter((p) => p.open).map((p) => ({
        party: p.party,
        name: NAMES[p.party] || `Phái ${p.party}`,
        open: !!p.open,
      })),
    };
  }
  function doChange(r, party) {
    const rule = partyRule(party);
    if (!rule || !rule.open) return { ok: false, error: 'Môn phái này chưa mở.' };
    if ((r.party | 0) === party) return { ok: false, error: 'Không thể đổi sang cùng môn phái hiện tại.' };
    if (count(r, rules.token) >= 1) {
      for (const it of bag(r)) if (it.id === rules.token && it.count > 0) { it.count -= 1; break; }
      if (r.inventory) r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
    } else {
      const fee = 500000;
      if ((r.copper || 0) < fee) return { ok: false, error: `Cần 1 Bùa Đổi Môn Phái hoặc ${fee.toLocaleString('vi-VN')} đồng.` };
      r.copper -= fee;
    }
    const from = r.party | 0;
    r.party = party;
    convertSkills(r, from, party);
    save();
    const NAMES = { 1: 'Thiếu Lâm', 2: 'Đào Hoa', 3: 'Cổ Mộ', 4: 'Toàn Chân' };
    return { ok: true, party, message: `Đã đổi môn phái sang ${NAMES[party] || 'Phái ' + party} & tự chuyển đổi kỹ năng phái!` };
  }

  // Dormant for the mirror: the sect menu only appears on NPC interaction, so nothing is pushed here.
  function login() {}

  return {
    handle,
    login,
    open,
    summary,
    doChange,
    packets: {
      C_CHANGE, C_EQUIP_INFO, C_EQUIP_CHANGE, S_OPEN, S_RESULT, S_EQUIP_INFO, S_EQUIP_RESULT,
      sizes: { [C_CHANGE]: 1, [C_EQUIP_INFO]: 7, [C_EQUIP_CHANGE]: 7 },
    },
  };
};
module.exports.packets = {
  C_CHANGE, C_EQUIP_INFO, C_EQUIP_CHANGE, S_OPEN, S_RESULT, S_EQUIP_INFO, S_EQUIP_RESULT,
  sizes: { [C_CHANGE]: 1, [C_EQUIP_INFO]: 7, [C_EQUIP_CHANGE]: 7 },
};
module.exports.parties = rules.parties;
