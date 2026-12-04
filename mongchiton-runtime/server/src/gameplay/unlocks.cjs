// Mở tính năng (feature unlocks). The original server opened several systems only after a quest;
// this server has one captured quest (4010), so every quest-gated feature is reported open for every
// character. Level gates stay: the client applies them itself. See docs/FEATURE-UNLOCKS.md.
//
// S 1190 FeatureList  u16 n × {i32 id, u8 open, i32 request}
//   Read by the `eventbar` plugin in main.js (build 7c1bebf98598), which stores it as the
//   `game.features` Map that every `features.get(id) === true` check in the client reads.
//   The client replaces the whole map on each packet, so the list must be complete every time.
//   `request` only matters for ids <= 100 (the "Nhận quà" gift event countdown).
const S_FEATURES = 1190;

// The ids the client checks, from `Fc` (the guide), `Bi` (the Công pháp tabs) and `qd` (the event
// bar) in main.js. Only the quest-gated ones are opened.
const FEATURE = Object.freeze({
  cisha: 2002, // Thích Khách Mật Lệnh (guide step only; the system has its own state packet)
  chienhon: 2064, // Chiến hồn (guide step)
  dugu: 2070, // Công pháp → Độc Cô 9 Kiếm tab (level 62 stays)
  gl18: 2077, // Công pháp → GL 18 Chưởng tab (level 70 stays)
  dck: 2090, // Công pháp → Dịch Cân Kinh tab (level 61 stays)
  dantian: 2092, // Đan điền guide step ("mở sau nhiệm vụ của Trưởng Lão ở Tương Dương")
});
const OPEN = Object.freeze(Object.values(FEATURE));
// Left closed on purpose: they are operator switches, not quest locks, and open UI for systems this
// server does not implement (gift events 1..100, mount "Thần" buttons 105/107, rank 2099,
// Tiền Trang 2221, Đoạn Chiến Thương 3004, Điểm danh 3005).

module.exports = function ({ send, weapon }) {
  function features(ws) {
    send(ws, S_FEATURES, (w) => {
      w.u16(OPEN.length);
      for (const id of OPEN) w.i32(id).u8(1).i32(0);
    });
  }
  // Level-crossing grants that the original handed out through quests (first ám khí at 14, first
  // bow at 60). Checked per tick because levels rise from many places (kills, quests, dungeons,
  // admin edits); the client store only learns about the grant from a fresh S781/S785.
  function check(ws) {
    const level = ws.role.level || 1;
    if (ws.unlockLevel === level) return;
    ws.unlockLevel = level;
    if (weapon.unlock(ws.role)) weapon.state(ws);
  }
  return {
    features,
    login(ws) {
      features(ws);
      check(ws);
    },
    tick(ws) {
      if (ws.ready && ws.role) check(ws);
    },
  };
};
module.exports.S_FEATURES = S_FEATURES;
module.exports.FEATURE = FEATURE;
module.exports.OPEN = OPEN;
