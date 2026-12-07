// Handlers for Mall utility items, EXP pills/boxes, Zhenqi dolls, and treasure chests (drugType: 0).
const rules = require('../../data/chest-rules.json');

module.exports = function createConsumables({
  send,
  save,
  inventory,
  reward,
  self,
  sheet,
  state,
  onZhenqi = () => {},
  random = Math.random,
}) {
  const notice = (ws, text) => send(ws, 112, (w) => w.u8(1).str(text));

  function takeBagItem(r, itemId, count) {
    const slots = (r.inventory?.slots || []).filter((it) => it.slot >= 100 && it.id === itemId);
    const total = slots.reduce((s, it) => s + (it.count || 0), 0);
    if (total < count) return false;
    let left = count;
    for (const it of slots) {
      const n = Math.min(left, it.count);
      it.count -= n;
      left -= n;
      if (left <= 0) break;
    }
    r.inventory.slots = r.inventory.slots.filter((it) => it.count > 0);
    return true;
  }

  function use(ws, item) {
    const r = ws.role;
    if (!ws.ready || !r) return false;

    // 1017 Tẩy Tủy Đơn: reset allocated attribute points back to r.free.
    if (item.id === 1017) {
      const spent = (r.points || [0, 0, 0, 0]).reduce((a, b) => a + b, 0);
      if (spent <= 0) { notice(ws, 'Chưa có điểm tiềm năng nào đã cộng để tẩy.'); return true; }
      r.free = (r.free || 0) + spent;
      r.points = [0, 0, 0, 0];
      item.count--;
      save(); sheet(ws); self(ws);
      notice(ws, `Đã dùng Tẩy Tủy Đơn, hoàn lại ${spent} điểm tiềm năng.`);
      return true;
    }

    // 9101 Búp Bê Chân Khí (Trống) -> 9102 (Đầy), and 9102 -> +zhenqi.
    if (item.id === 9101) {
      const amt = rules.zhenqiDollAmount;
      r.zhenqi ||= { now: 0, max: 1000000 };
      if (r.zhenqi.now < amt) { notice(ws, `Cần ít nhất ${amt} chân khí để nạp vào búp bê.`); return true; }
      if (!inventory.grant(r, 9102, 1)) { notice(ws, 'Túi đồ không đủ chỗ trống.'); return true; }
      r.zhenqi.now -= amt;
      item.count--;
      onZhenqi(ws); save(); self(ws);
      notice(ws, `Đã nạp ${amt} chân khí vào Búp Bê Chân Khí (Đầy).`);
      return true;
    }
    if (item.id === 9102) {
      const amt = rules.zhenqiDollAmount;
      r.zhenqi ||= { now: 0, max: 1000000 };
      if (r.zhenqi.now >= r.zhenqi.max) { notice(ws, 'Chân khí đã đầy.'); return true; }
      const gained = Math.min(amt, r.zhenqi.max - r.zhenqi.now);
      r.zhenqi.now += gained;
      item.count--;
      onZhenqi(ws); save(); self(ws);
      notice(ws, `Đã hấp thụ +${gained} chân khí từ Búp Bê Chân Khí.`);
      return true;
    }

    // Direct EXP pills & boxes (2001-2005, 1325, 2035-2038).
    const expGain = rules.expItems[item.id];
    if (expGain) {
      const levels = reward(r, expGain, 0);
      item.count--;
      if (levels) state(ws);
      save(); sheet(ws); self(ws);
      notice(ws, `Nhận +${expGain} EXP${levels ? `, tăng ${levels} cấp!` : '.'}`);
      return true;
    }

    // Fixed bundles (e.g. 7003 Bó Hoa Hồng, 3401 Túi KN x5).
    const bundle = rules.bundles[item.id];
    if (bundle) {
      const inv = r.inventory;
      const freeSlots = inv.pages * 30 - inv.slots.filter((it) => it.slot >= 100).length;
      if (freeSlots < bundle.items.length) { notice(ws, `Cần ít nhất ${bundle.items.length} ô trống trong túi.`); return true; }
      for (const [gid, qty] of bundle.items) inventory.grant(r, gid, qty);
      item.count--;
      save(); self(ws);
      notice(ws, `Đã mở ${bundle.label}.`);
      return true;
    }

    // Random reward chests / treasure maps / Tầm bảo.
    const chest = rules.chests[item.id];
    if (chest) {
      if (chest.keyId && !takeBagItem(r, chest.keyId, 1)) {
        notice(ws, 'Thiếu chìa khóa / Đá Thiên Nhãn để mở bảo rương này.');
        return true;
      }
      const pick = chest.pool?.length ? chest.pool[Math.floor(random() * chest.pool.length)] : null;
      if (pick && !inventory.grant(r, pick[0], pick[1])) {
        if (chest.keyId) inventory.grant(r, chest.keyId, 1);
        notice(ws, 'Túi đồ không đủ chỗ trống.');
        return true;
      }
      const parts = [];
      if (chest.copper) { r.copper = (r.copper || 0) + chest.copper; parts.push(`+${chest.copper} đồng`); }
      if (chest.exp) { const lv = reward(r, chest.exp, 0); if (lv) state(ws); parts.push(`+${chest.exp} EXP`); }
      if (chest.zhenqi) {
        r.zhenqi ||= { now: 0, max: 1000000 };
        r.zhenqi.now = Math.min(r.zhenqi.max, r.zhenqi.now + chest.zhenqi);
        onZhenqi(ws);
        parts.push(`+${chest.zhenqi} chân khí`);
      }
      if (pick) parts.push(`vật phẩm #${pick[0]} x${pick[1]}`);
      item.count--;
      save(); sheet(ws); self(ws);
      notice(ws, `Mở ${chest.label}: nhận ${parts.join(', ')}.`);
      return true;
    }

    return false;
  }

  return { use };
};
