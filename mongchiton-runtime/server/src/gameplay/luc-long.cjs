// Lục Long (six-dragons) + Kim Phụng Điêu — ported from newer build 29ee050459b0, module m-luc-long.
//   Panel + store/packets: src/chunk-RNZ24AE2.js (enums `P`/`j`; readers `K`/`z`; socket wiring main.js).
//   C 0xc52 (3154) Open:  (empty)
//   S 0xc53 (3155) State: u8 long, u8 dieu, i32 (ignored), i32 (ignored)
//   S 0xc54 (3156) Cfg:   u8 slotCount, slotCount*(i32 pos, u8 slot, i32 ma0, i32 mon10, i32 skill),
//                         u16 monCount, monCount*(i32 monId, u8 star, f64 attack, f64 defence,
//                         f64 crit, f64 dodge, f64 hp, i32 voCong), i32 voCongMax
// ADD-SAFE: 3154-3156 are a fresh range the mirrored build 7c1bebf98598 never uses -> dormant for it.
// A role owns a dragon kind only when flagged (admin / future equip hook); the mirror owns neither, so
// State is {0,0} and Cfg is empty. The slot skill/mon10 ids come from the captured client config; the
// `mon` star-stat table is server-authoritative (server/data/luc-long.json, empty by default, LOCAL).
// See docs/PROTOCOL-LUC-LONG.md.
const rules = require('../../data/luc-long.json');

const C_OPEN = 0xc52, S_STATE = 0xc53, S_CFG = 0xc54;
const KINDS = ['long', 'dieu'];

function init(r) {
  r.luclong ||= { long: false, dieu: false };
  const l = r.luclong;
  l.long = !!l.long; l.dieu = !!l.dieu;
  return l;
}
const owns = (l) => l.long || l.dieu;

module.exports = function createLucLong({ send, save = () => {} }) {
  function state(ws) {
    const l = init(ws.role);
    send(ws, S_STATE, (w) => w.u8(l.long ? 1 : 0).u8(l.dieu ? 1 : 0).i32(0).i32(0));
  }
  function cfg(ws) {
    const l = init(ws.role);
    // Slots for the kinds the role owns, built from the captured client config.
    const slots = [];
    for (const key of KINDS) {
      if (!l[key]) continue;
      const k = rules.kinds[key];
      for (let i = 0; i < k.skills.length; i++)
        slots.push({ pos: i, slot: i, ma0: 0, mon10: k.mon10[i] | 0, skill: k.skills[i] | 0 });
    }
    const mon = Array.isArray(rules.mon) ? rules.mon : []; // LOCAL: empty by default (server-authoritative)
    send(ws, S_CFG, (w) => {
      w.u8(Math.min(255, slots.length));
      for (const s of slots) w.i32(s.pos).u8(s.slot).i32(s.ma0).i32(s.mon10).i32(s.skill);
      w.u16(Math.min(0xffff, mon.length));
      for (const m of mon)
        w.i32(m.monId | 0).u8(m.star | 0).f64(m.attack || 0).f64(m.defence || 0).f64(m.crit || 0)
          .f64(m.dodge || 0).f64(m.hp || 0).i32(m.voCong | 0);
      w.i32(rules.voCongMax | 0);
    });
  }
  function open(ws) { init(ws.role); state(ws); cfg(ws); }

  function handle(ws, id, b) {
    if (id !== C_OPEN) return false;
    if (b.length !== 0) throw Error('luclong open length');
    if (ws.ready) open(ws);
    return true;
  }
  // Dormant for the mirror: only push if the role actually owns a dragon kind.
  function login(ws) { if (owns(init(ws.role))) open(ws); }

  return {
    init, handle, login, state, cfg,
    packets: { C_OPEN, S_STATE, S_CFG, sizes: { [C_OPEN]: 0 } },
  };
};
module.exports.init = init;
module.exports.packets = { C_OPEN, S_STATE, S_CFG, sizes: { [C_OPEN]: 0 } };
module.exports.rules = rules;
