// Vạn Bảo Các (gem-appraisal betting) — ported from newer build 29ee050459b0, module m-van-bao.
//   Panel strings: src/chunk-PZPPDXP5.js; packets + readers (Vtt/ztt) are inline in main.js.
//   C 0xbfe (3070) Op:  op1 -> u8(1) (info request)
//                       op2 -> u8(2), u8 count, count*(u8 group, u8 cell, i32 lệnh)  (submit picks)
//   S 0xbff (3071) Info:  i32 left(ms, -1=chờ), i32 price, i32 token(held), u8 groupCount,
//                         groupCount*(u16 mult*10, u8 cellCount,
//                                     cellCount*(u8 gemCount, gemCount*i32 gemId, i32 mine))
//   S 0xc00 (3072) SubmitAck: u8 ok
//   S 0xc01 (3073) Reveal:    i32 gem, u32 mob
// ADD-SAFE: 3070-3073 are a fresh range the mirrored build 7c1bebf98598 never uses -> dormant for it.
// The reward groups / lệnh price / round timing are LOCAL (server/data/van-bao.json). A round is
// per-role: the first pick starts a roundMs timer; when it expires (checked on tick / info) the server
// reveals a gem (S 0xc01) and locks the TPoint reward for any winning pick. Correction to the delta
// doc: the real ids are 0xbfe-0xc01, not 0xc4f-0xc51 (those are m-tinh-linh). See docs/PROTOCOL-VAN-BAO.md.
const rules = require('../../data/van-bao.json');

const C_OP = 0xbfe;
const S_INFO = 0xbff, S_ACK = 0xc00, S_REVEAL = 0xc01;
const GROUPS = Array.isArray(rules.groups) ? rules.groups : [];
const ALL_GEMS = GROUPS.flatMap((g) => g.cells.flatMap((c) => c.gems || []));

function init(r) {
  r.vanbao ||= { picks: [], startedAt: 0, revealed: false };
  const v = r.vanbao;
  if (!Array.isArray(v.picks)) v.picks = [];
  return v;
}
const bag = (r) => (r.inventory?.slots || []).filter((it) => (it.slot || 0) >= 100);
const count = (r, id) =>
  id ? bag(r).reduce((n, it) => (it.id === id ? n + (it.count || 0) : n), 0) : 0;
function spend(r, id, n) {
  if (count(r, id) < n) return false;
  let left = n;
  for (const it of bag(r)) if (it.id === id && left > 0) { const t = Math.min(left, it.count || 0); it.count -= t; left -= t; }
  if (r.inventory) r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
  return true;
}
const cell = (g, c) => GROUPS[g] && GROUPS[g].cells[c];
const mineOn = (v, g, c) => v.picks.filter((p) => p.group === g && p.cell === c).reduce((n, p) => n + p.lenh, 0);

module.exports = function createVanBao({ send, save = () => {}, mail = null }) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));

  function info(ws) {
    const r = ws.role, v = init(r);
    const left = v.picks.length ? Math.max(0, v.startedAt + rules.roundMs - Date.now()) : -1;
    send(ws, S_INFO, (w) => {
      w.i32(left).i32(rules.price | 0).i32(count(r, rules.token));
      w.u8(Math.min(255, GROUPS.length));
      for (let g = 0; g < GROUPS.length; g++) {
        const grp = GROUPS[g];
        w.u16(Math.round((grp.mult || 0) * 10)).u8(Math.min(255, grp.cells.length));
        for (let c = 0; c < grp.cells.length; c++) {
          const gems = grp.cells[c].gems || [];
          w.u8(Math.min(255, gems.length));
          for (const id of gems) w.i32(id | 0);
          w.i32(mineOn(v, g, c));
        }
      }
    });
  }

  // Reveal the Khoáng Thạch once the round timer is up: draw a gem, pay winning picks (TPoint-locked),
  // and reset the round. Called from tick() and lazily from info().
  function reveal(ws) {
    const r = ws.role, v = init(r);
    if (!v.picks.length || Date.now() < v.startedAt + rules.roundMs) return false;
    const gem = ALL_GEMS.length ? ALL_GEMS[Math.floor(Math.random() * ALL_GEMS.length)] : 0;
    const mob = 1 + Math.floor(Math.random() * 1000);
    let reward = 0;
    for (const p of v.picks) {
      const cl = cell(p.group, p.cell);
      if (cl && (cl.gems || []).includes(gem)) reward += (rules.price | 0) * p.lenh * (GROUPS[p.group].mult || 0);
    }
    v.picks = []; v.startedAt = 0; v.revealed = true;
    if (reward > 0 && r.wallet) {
      r.wallet.locked = (r.wallet.locked || 0) + reward;
      send(ws, 850, (w) => w.f64(r.wallet.gold || 0).f64(r.wallet.locked || 0).f64(0));
      if (typeof mail === 'function') { try { mail(r, reward); } catch { /* best-effort */ } }
    }
    save();
    send(ws, S_REVEAL, (w) => w.i32(gem).u32(mob));
    if (reward > 0) notice(ws, 'Giám bảo trúng thưởng! Nhận ' + reward.toLocaleString('vi-VN') + ' TPoint khóa.');
    return true;
  }

  function submit(ws, picks) {
    const r = ws.role, v = init(r);
    if (reveal(ws)) { /* an overdue round resolved first */ }
    // Validate every pick, then spend one Giám Bảo Lệnh per lệnh placed.
    let need = 0;
    for (const p of picks) {
      if (!cell(p.group, p.cell) || p.lenh <= 0) { notice(ws, 'Lựa chọn giám bảo không hợp lệ.'); send(ws, S_ACK, (w) => w.u8(0)); return; }
      need += p.lenh;
    }
    if (need <= 0) { send(ws, S_ACK, (w) => w.u8(0)); return; }
    if (!spend(r, rules.token, need)) { notice(ws, 'Không đủ Giám Bảo Lệnh.'); send(ws, S_ACK, (w) => w.u8(0)); return; }
    if (!v.picks.length) { v.startedAt = Date.now(); v.revealed = false; }
    for (const p of picks) v.picks.push({ group: p.group, cell: p.cell, lenh: p.lenh });
    save();
    send(ws, S_ACK, (w) => w.u8(1));
    info(ws);
  }

  function handle(ws, id, b) {
    if (id !== C_OP) return false;
    if (!b.length) throw Error('vanbao length');
    const op = b[0];
    if (!ws.ready) return true;
    if (op === 1) {
      if (b.length !== 1) throw Error('vanbao length');
      init(ws.role); reveal(ws); info(ws);
    } else if (op === 2) {
      const n = b.length >= 2 ? b[1] : 0;
      if (b.length !== 2 + n * 6) throw Error('vanbao length');
      const picks = [];
      for (let i = 0; i < n; i++) {
        const off = 2 + i * 6;
        picks.push({ group: b[off], cell: b[off + 1], lenh: b.readInt32BE(off + 2) });
      }
      submit(ws, picks);
    } else {
      throw Error('vanbao op');
    }
    return true;
  }
  function tick(ws) { if (ws.ready && ws.role && init(ws.role).picks.length) reveal(ws); }
  // Dormant for the mirror: only push if the role has an open giám-bảo round.
  function login(ws) { if (init(ws.role).picks.length) info(ws); }

  return {
    init, handle, login, tick, info,
    packets: { C_OP, S_INFO, S_ACK, S_REVEAL, sizes: {} },
  };
};
module.exports.init = init;
module.exports.packets = { C_OP, S_INFO, S_ACK, S_REVEAL, sizes: {} };
module.exports.rules = rules;
