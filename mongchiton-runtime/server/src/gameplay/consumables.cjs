// Handlers for Mall utility items, EXP pills/boxes, Zhenqi dolls, guild tokens, divine pills,
// treasure chests, and LOCAL kind-based fallbacks (kind 11/15/22/27/37) for drugType: 0 items.
const rules = require('../../data/chest-rules.json');
const { itemDefinitions } = require('./inventory.cjs');
const defById = new Map(itemDefinitions.map((d) => [d.id, d]));

module.exports = function createConsumables({
  send,
  save,
  inventory,
  reward,
  self,
  sheet,
  state,
  clients,
  roles,
  stats,
  mounts,
  effects,
  resources,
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

  function openChest(ws, r, item, chest, label) {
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
    if (pick) parts.push(`${defById.get(pick[0])?.name || '#' + pick[0]} x${pick[1]}`);
    item.count--;
    save(); sheet(ws); self(ws);
    notice(ws, `Mở ${label}: nhận ${parts.join(', ')}.`);
    return true;
  }

  function use(ws, item) {
    const r = ws.role;
    if (!ws.ready || !r) return false;
    const def = defById.get(item.id);

    // 1012 Loa Nhỏ: broadcast a world announcement to all online players.
    if (item.id === 1012) {
      item.count--;
      const msg = `[Loa Nhỏ] ${r.name} vừa gửi lời chào tới toàn thể võ lâm!`;
      if (clients) for (const peer of clients) if (peer.ready) send(peer, 112, (w) => w.u8(0).str(msg));
      else notice(ws, msg);
      save();
      return true;
    }

    // 1014 Thưởng Phạt Lệnh: advance one active quest objective by 1 step.
    if (item.id === 1014) {
      const active = r.tasks?.active || {};
      const entry = Object.entries(active).find(([, st]) => Array.isArray(st?.counts) && st.counts.length > 0);
      if (!entry) { notice(ws, 'Hiện không có nhiệm vụ nào đang thực hiện để dùng Thưởng Phạt Lệnh.'); return true; }
      entry[1].counts[0] = (entry[1].counts[0] || 0) + 1;
      item.count--;
      save();
      notice(ws, 'Đã dùng Thưởng Phạt Lệnh: tăng tiến độ nhiệm vụ hiện tại.');
      return true;
    }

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

    // 2031-2034 Tứ Thánh Thú Lệnh: contribute directly to guild gong & treasury.
    if (item.id >= 2031 && item.id <= 2034) {
      const allRoles = typeof roles === 'function' ? roles() : [];
      const g = allRoles.map((v) => v.guildData).filter(Boolean).find((x) => x.members?.some((m) => m.id === r.id));
      if (!g) { notice(ws, 'Cần gia nhập bang hội trước khi nộp Thánh Thú Lệnh.'); return true; }
      const me = g.members.find((m) => m.id === r.id);
      me.gong = (me.gong || 0) + 100;
      g.copper = (g.copper || 0) + 10000;
      item.count--;
      save();
      notice(ws, `Đã nộp ${def?.name || 'Thánh Thú Lệnh'}: +100 bang cống, +10.000 quỹ bang ${g.name}.`);
      return true;
    }

    // 9214 Thú Cưỡi Thần Đơn: +5000 EXP for active mount.
    if (item.id === 9214) {
      const list = r.mounts?.list || [];
      if (!list.length) { notice(ws, 'Chưa có thú cưỡi để dùng Thú Cưỡi Thần Đơn.'); return true; }
      if (mounts?.gain) mounts.gain(ws, 5000);
      else require('./mount-growth.cjs').gain(list[0], 5000);
      item.count--;
      save(); sheet(ws); self(ws);
      notice(ws, 'Đã dùng Thú Cưỡi Thần Đơn: thú cưỡi nhận +5.000 EXP!');
      return true;
    }

    // 9546 / 9547 / 9561 Thần Đơn (Cao): grant +150,000 zhenqi + system blessing.
    if ([9546, 9547, 9561].includes(item.id)) {
      r.zhenqi ||= { now: 0, max: 1000000 };
      const gained = Math.min(150000, r.zhenqi.max - r.zhenqi.now);
      r.zhenqi.now += gained;
      if (item.id === 9546 && r.dantian) r.dantian.zhufu = (r.dantian.zhufu || 0) + 50;
      if (item.id === 9547 && r.weapon?.bow) r.weapon.bow.lucky = (r.weapon.bow.lucky || 0) + 50;
      if (item.id === 9561 && r.jingjie) r.jingjie.zhufu = (r.jingjie.zhufu || 0) + 50;
      item.count--;
      onZhenqi(ws); save(); self(ws);
      notice(ws, `Đã dùng ${def?.name || 'Thần Đơn'}: +${gained} chân khí và +50 điểm chúc phúc.`);
      return true;
    }

    // 30403 Hắc Ngọc Đoạn Tục Cao: full HP recovery + cleanse poison/bleed.
    if (item.id === 30403) {
      const max = typeof stats === 'function' ? stats(r) : { hp: 1000 };
      r.combat ||= {};
      r.combat.hp = max.hp;
      if (effects && ws.entity) {
        for (const bid of [53012, 5001, 5006]) effects.remove(ws.entity, bid);
      }
      item.count--;
      save(); self(ws); resources?.(ws);
      notice(ws, 'Đã dùng Hắc Ngọc Đoạn Tục Cao: hồi đầy sinh lực và giải độc!');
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

    // Specific chests / treasure maps / Tầm bảo.
    const chest = rules.chests[item.id];
    if (chest) return openChest(ws, r, item, chest, chest.label);

    // Generic LOCAL kind-based fallbacks for kind 11 (gift bags), 15/22/37 (chests), and 27 (herbs/food).
    const fb = def && rules.kindFallback?.[def.kind];
    if (fb) {
      if (def.kind === 27) {
        const max = typeof stats === 'function' ? stats(r) : { hp: 1000, mp: 500, pp: 100 };
        r.combat ||= {};
        r.combat.hp = Math.min(max.hp, (r.combat.hp ?? max.hp) + (fb.hp || 0));
        r.combat.mp = Math.min(max.mp, (r.combat.mp ?? max.mp) + (fb.mp || 0));
        r.combat.pp = Math.min(max.pp, (r.combat.pp ?? max.pp) + (fb.pp || 0));
        item.count--;
        save(); self(ws); resources?.(ws);
        notice(ws, `Đã dùng ${def.name}: hồi +${fb.hp} HP, +${fb.mp} MP, +${fb.pp} thể lực.`);
        return true;
      }
      return openChest(ws, r, item, fb, def.name || 'Hộp quà');
    }

    return false;
  }

  return { use };
};
