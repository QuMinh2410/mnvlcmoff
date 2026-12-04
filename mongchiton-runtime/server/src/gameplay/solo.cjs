// Solo play: what the server does when an activity that needs a second person is played alone.
// Every number and name it uses is a LOCAL rule in server/data/solo-rules.json; docs/SOLO-PLAY.md
// lists, system by system, the requirement found and the fallback chosen.
//   consent(asker, target)  may the server answer for `target` (offline) on the asker's behalf?
//   standIns(ws)            the stand-in partner/master, created once when no other character exists
//   isStandIn(role)         a stand-in never logs in and is skipped by bot templates
// SOLO_RULES=<path> swaps in another copy of the file (a host's own choices, or a test's short timers).
const catalog = process.env.SOLO_RULES
  ? JSON.parse(require('node:fs').readFileSync(process.env.SOLO_RULES, 'utf8'))
  : require('../../data/solo-rules.json');

module.exports = function solo({ clients, roles, save, createRole = null, init = () => {}, rules = catalog }) {
  const online = id => [...clients].some(p => p.ready && p.role?.id === id);
  const isStandIn = r => !!r && r.account === rules.standIns?.account;
  // The asker is the only human playing right now.
  const alone = ws => ![...clients].some(p => p !== ws && p.ready && p.role && p.role.id !== ws.role.id);
  function consent(ws, target) {
    if (!target || target.id === ws.role.id || online(target.id)) return false;
    if (isStandIn(target)) return true;
    const mode = rules.offlineConsent;
    if (mode === 'always') return true;
    if (mode === 'off') return false;
    if (target.account && target.account === ws.role.account) return true;
    return mode === 'alone' && alone(ws);
  }
  // Stand-ins are created at login, once, and only when the save holds no other character at all.
  // They are plain saved characters on a reserved account that never logs in.
  function standIns(ws) {
    const cfg = rules.standIns, r = ws.role;
    if (!cfg?.enabled || !createRole || isStandIn(r)) return null;
    const others = roles().filter(a => a.id !== r.id && !isStandIn(a));
    if (others.length) return null;
    const make = (row, level) => {
      let a = roles().find(x => isStandIn(x) && x.name === row.name);
      if (!a) {
        a = createRole({ account: cfg.account, name: row.name, party: row.party, head: row.head, sex: row.sex });
        a.sex = row.sex || 0;                      // createRole only keeps a truthy sex
        a.level = Math.max(1, level);
        init(a);
        save();
      }
      return a;
    };
    const want = (r.sex || 0) === 1 ? 0 : 1;
    const row = (cfg.partner || []).find(p => (p.sex || 0) === want);
    const partner = row ? make(row, r.level || 1) : null;
    const master = cfg.master ? make(cfg.master, cfg.master.level || 60) : null;
    return { partner, master };
  }
  return { rules, alone, consent, standIns, isStandIn, online };
};
module.exports.rules = catalog;
