// Pack C — Thưởng Bảng Xếp Hạng Hàng Ngày (structured from official program526 rankaward.xml).
// Players can claim 1 daily reward per leaderboard (Lực Chiến, Cấp Độ, Phú Hào), resetting at 00:00 local time.
const DATA = require('../../data/rank-awards.json');

const BOARDS = [
  { key: 'power', label: 'BXH Lực Chiến' },
  { key: 'level', label: 'BXH Cấp Độ' },
  { key: 'copper', label: 'BXH Phú Hào' },
];

function todayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function init(r) {
  r.rankAwards ||= { day: '', claimed: {} };
  if (!r.rankAwards.claimed || typeof r.rankAwards.claimed !== 'object') r.rankAwards.claimed = {};
  const today = todayKey();
  if (r.rankAwards.day !== today) {
    r.rankAwards.day = today;
    r.rankAwards.claimed = {};
  }
  return r.rankAwards;
}

function rankOf(r, allRoles, key, powerFn) {
  const list = (allRoles || [r]).filter(Boolean);
  const valOf = (role) => {
    if (key === 'power') return powerFn ? powerFn(role) : (role.level || 1) * 1000;
    if (key === 'level') return (role.level || 1) * 1e9 + (role.exp || 0);
    return role.copper || 0;
  };
  const sorted = [...list].sort((a, b) => valOf(b) - valOf(a));
  const idx = sorted.findIndex((x) => x.id === r.id);
  return idx >= 0 ? idx + 1 : sorted.length + 1;
}

function tierForRank(rank) {
  return DATA.tiers.find((t) => rank <= t.maxRank) || DATA.tiers[DATA.tiers.length - 1];
}

function doClaim(r, allRoles, boardKey, { powerFn, reward, grant } = {}) {
  const st = init(r);
  const board = BOARDS.find((b) => b.key === boardKey);
  if (!board) return { ok: false, error: 'Bảng xếp hạng không hợp lệ.' };
  if (st.claimed[board.key]) return { ok: false, error: `Bạn đã nhận thưởng ${board.label} hôm nay rồi.` };

  const rank = rankOf(r, allRoles, board.key, powerFn);
  const tier = tierForRank(rank);
  if (reward) reward(r, tier.exp || 0, tier.copper || 0);
  else r.copper = (r.copper || 0) + (tier.copper || 0);
  if (tier.zhenqi && r.zhenqi) {
    r.zhenqi.now = Math.min(r.zhenqi.max || 999999, (r.zhenqi.now || 0) + tier.zhenqi);
  }
  if (grant) {
    for (const it of tier.items || []) grant(r, it.id, it.count);
  }
  st.claimed[board.key] = Date.now();
  return {
    ok: true,
    message: `Nhận thưởng ${board.label} (Hạng #${rank} — ${tier.label}): +${(tier.copper || 0).toLocaleString('vi-VN')} đồng, +${(tier.exp || 0).toLocaleString('vi-VN')} EXP!`,
  };
}

function summary(r, allRoles, powerFn) {
  const st = init(r);
  return {
    day: st.day,
    boards: BOARDS.map((b) => {
      const rank = rankOf(r, allRoles, b.key, powerFn);
      const tier = tierForRank(rank);
      return {
        key: b.key,
        label: b.label,
        rank,
        tierLabel: tier.label,
        copper: tier.copper,
        exp: tier.exp,
        zhenqi: tier.zhenqi,
        items: tier.items,
        claimed: !!st.claimed[b.key],
      };
    }),
  };
}

module.exports = function createRankAwards() {
  return { init, summary, doClaim, data: DATA };
};
module.exports.init = init;
module.exports.summary = summary;
module.exports.doClaim = doClaim;
module.exports.data = DATA;
