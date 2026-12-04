// Hiệu ứng bay (flying effects) — ported from the newer build 29ee050459b0.
//   Panel:  src/m-hieu-ung-V7KVQFWI.js   Store/packets: src/chunk-Q2BG4H2M.js
//   C 0xc9e (3230) FlyEffectSet:   i32 id          (id = -1 clears the shown effect)
//   S 0xc9f (3231) FlyEffectState:  i32 shown, u8 count, count×(i32 id, i32 effect, str name, f64 end),
//                                   u8 open         (open=1 asks the client to pop the panel open)
// ADD-SAFE: 0xc9e/0xc9f are a fresh packet pair the mirrored build 7c1bebf98598 never uses, so the
// server handler is dormant for the mirror (that client has no Hiệu ứng bay panel and ignores S 0xc9f).
// Local rules (names — the client ships none) live in server/data/flying-effects.json. The actual
// in-world rendering of a shown effect needs a client the mirror does not have; the server only tracks
// ownership + the chosen effect and answers the panel, which is purely additive.
const C_SET = 0xc9e;
const S_STATE = 0xc9f;
const rules = require('../../data/flying-effects.json');

module.exports = function flyingEffects({ send, save = () => {} }) {
  function norm(role) {
    if (!role.qixuan || typeof role.qixuan !== 'object') role.qixuan = { shown: -1, items: [] };
    if (!Array.isArray(role.qixuan.items)) role.qixuan.items = [];
    if (typeof role.qixuan.shown !== 'number') role.qixuan.shown = -1;
    return role.qixuan;
  }
  // Owned entries that have not expired (end === 0 means permanent).
  function active(q, now = Date.now()) {
    return q.items.filter((it) => !it.end || it.end > now);
  }
  // Drops expired entries and a shown-id that is no longer owned. Returns true if anything changed.
  function prune(role) {
    const q = norm(role);
    const live = active(q);
    let changed = false;
    if (live.length !== q.items.length) { q.items = live; changed = true; }
    if (q.shown !== -1 && !live.some((it) => it.id === q.shown)) { q.shown = -1; changed = true; }
    return changed;
  }
  function write(w, role, open) {
    const q = norm(role);
    const live = active(q);
    w.i32(q.shown).u8(Math.min(255, live.length));
    for (const it of live.slice(0, 255)) w.i32(it.id).i32(it.effect).str(it.name || '').f64(it.end || 0);
    w.u8(open ? 1 : 0);
  }
  function state(ws, open) {
    if (prune(ws.role)) save();
    send(ws, S_STATE, (w) => write(w, ws.role, open));
  }
  // Grant a flying-effect item to a role. durationMs <= 0 means permanent. Returns false for an id the
  // catalog does not know. Used by admin edits / box rewards; never by the mirror on its own.
  function grant(role, itemId, durationMs = 0) {
    const def = rules.items[String(itemId)];
    if (!def) return false;
    const q = norm(role);
    const end = durationMs > 0 ? Date.now() + durationMs : 0;
    const existing = q.items.find((it) => it.id === Number(itemId));
    if (existing) existing.end = end === 0 || existing.end === 0 ? 0 : Math.max(existing.end, end);
    else q.items.push({ id: Number(itemId), effect: def.effect, name: def.name, end });
    return true;
  }
  function handle(ws, id, b) {
    if (id !== C_SET) return false;
    if (b.length !== 4) throw Error('qixuan length');
    const want = b.readInt32BE(0);
    const q = norm(ws.role);
    if (want === -1) q.shown = -1;
    else if (active(q).some((it) => it.id === want)) q.shown = want;
    save();
    state(ws);
    return true;
  }
  // Dormant for the mirror: only pushes when the role actually owns flying effects, which a normal
  // mirrored-build character never does.
  function login(ws) {
    if (active(norm(ws.role)).length > 0) state(ws);
  }
  return { handle, login, state, grant, prune, active: (role) => active(norm(role)), packets: { C_SET, S_STATE, sizes: { [C_SET]: 4 } } };
};
module.exports.packets = { C_SET, S_STATE, sizes: { [C_SET]: 4 } };
