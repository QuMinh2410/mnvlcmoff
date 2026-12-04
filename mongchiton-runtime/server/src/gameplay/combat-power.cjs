// Lực chiến (combat power).
//
// What THIS client (build 7c1bebf98598) actually does, decoded:
//   - The power panels are m-suc-manh-RFDUU47W.js ("sức mạnh", labels 战斗力评定 / 综合战力评定 /
//     战力排名), its detailed breakdown helper chunk-FWJWP3DG.js (基础/装备/武学/坐骑/神兵 + per-system
//     加成 lines) and the small popup chunk-TSEFZ7XH.js ("查看战斗力" = "Xem lực chiến").
//   - Those panels are opened by the CLIENT event bus event `power:open {id, rank}` (emitted by
//     chunk-TSEFZ7XH `onPower` and chunk-PEL3CA2I ranking rows). They are pure renderers: every value
//     is read out of a supplied data object (`game.power.window` / `K[...]`). Grepping the render
//     chunks finds NO per-stat weight constants — the number is handed to them, not summed there.
//   - So there is no dedicated combat-power request/response opcode. The only server-visible
//     request/response that carries a rankable power number (including OTHER players', for inspect)
//     is the ranking protocol decoded in chunk-D2HUG73V: List request 501 -> List response 511, whose
//     row reader is {id:i32, name:str, value:f64, rank:u16, guild:str}. Combat power rides that `value`
//     column on its own "Lực chiến" board (see ranking.cjs + docs/PROTOCOL-LUC-CHIEN.md).
//
// Because the weighting is server-side (the client carries none), per the repo data-fidelity rule the
// weights below are a documented LOCAL balance constant, NOT decoded client numbers. The INPUTS are the
// exact stats the server already computes in gameplay stats() (atk/def/hp/mp/pp/crit/dodge) plus level,
// i.e. the aggregate of skill-stats, appearance realm, gear, mounts, công pháp and rèn trang bị.
const WEIGHTS = { atk: 2, def: 2, hp: 0.2, mp: 0.1, pp: 0.5, crit: 4, dodge: 4, level: 10 }; // LOCAL

// stats: the object returned by gameplay stats(role) — { hp, mp, pp, atk, def, crit, dodge }.
function compute(role, stats) {
  const s = stats || {};
  const n =
    (s.atk || 0) * WEIGHTS.atk +
    (s.def || 0) * WEIGHTS.def +
    (s.hp || 0) * WEIGHTS.hp +
    (s.mp || 0) * WEIGHTS.mp +
    (s.pp || 0) * WEIGHTS.pp +
    (s.crit || 0) * WEIGHTS.crit +
    (s.dodge || 0) * WEIGHTS.dodge +
    (role?.level || 1) * WEIGHTS.level;
  return Math.max(0, Math.floor(n));
}
module.exports = { compute, WEIGHTS };
