// Admin panel: the page at /admin/ and its JSON API at /admin-api/*.
// - Disabled (404) unless ADMIN_TOKEN is set to at least 16 characters, or ADMIN_LOCAL=1.
// - Only loopback clients by default: the site is plain HTTP, so the token must not cross the
//   network. Behind nginx, the client is X-Real-IP. Remote use: SSH tunnel, or ADMIN_REMOTE=1.
// - Requests carry "Authorization: Bearer <ADMIN_TOKEN>"; 10 failures per IP per 15 minutes → 429.
// - ADMIN_LOCAL=1 (run.sh / run.bat): no token. Ignored together with ADMIN_REMOTE=1. Without a
//   secret, the browser is the attack surface, so the Host must be localhost (DNS rebinding).
// - Every API request needs the X-VLCM-Admin header: a cross-site page cannot add it without a
//   CORS preflight, which this server never grants (CSRF).
// Edits run in this process on the live role objects, so they never race the checkpoint writer.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Limiter } = require('../auth/limiter.cjs');
const { hashPassword, validPassword } = require('../auth/accounts.cjs');
const { requiredExp, MAX_LEVEL } = require('../gameplay/progression.cjs');
const { itemDefinitions } = require('../gameplay/inventory.cjs');
const skills = require('../../data/skills.json');
const mountModels = require('../../data/mount-models.json');
const { ACTIONS, AdminError, int } = require('./actions.cjs');
const { learnable } = require('./vip.cjs');

const PAGE = path.join(__dirname, '../../public/admin.html');
const MIN_TOKEN = 16;
const LOOPBACK = /^(::ffff:)?127\.\d+\.\d+\.\d+$|^::1$/;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/i;
const HEADER = 'x-vlcm-admin';
const RELOGIN_NOTICE = 'Nhân vật vừa được quản trị viên cập nhật. Vui lòng vào lại game.';
const digest = s => crypto.createHash('sha256').update(String(s)).digest();
const skillById = new Map(skills.map(s => [s.id, s]));
const itemById = new Map(itemDefinitions.map(d => [d.id, d]));

module.exports = function createAdmin({
  token, allowRemote = false, local = false, roles, save, flush, init, grant, online, refresh, kick, notice,
  transfer, landing, scenes, accounts, log = console.log,
}) {
  const open = local === true && !allowRemote;
  const hasToken = typeof token === 'string' && token.length >= MIN_TOKEN;
  const enabled = open || hasToken;
  const expected = hasToken ? digest(token) : null;
  const failures = new Limiter({ limit: 10, windowMs: 15 * 60 * 1000 });

  const catalog = {
    maxLevel: MAX_LEVEL,
    items: itemDefinitions.map(d => ({ id: d.id, name: d.name, kind: d.kind ?? 1, position: d.position || 0, stack: d.stack || 99, limitGrade: d.limitGrade ?? 1, icon: d.iconBig ?? d.icon })),
    skills: skills.map(s => ({ id: s.id, name: s.name, party: s.party, tab: s.tab })),
    mounts: Object.entries(mountModels).map(([id, [name]]) => ({ id: Number(id), name })),
    scenes: [...scenes.values()].map(s => ({ id: s.id, name: s.name })).sort((a, b) => a.id - b.id),
  };

  function summary(r) {
    return { id: r.id, name: r.name, account: r.account, party: r.party, level: r.level || 1, scene: r.scene, online: !!online(r), vipTitle: r.vipTitle === true };
  }
  function itemRow(it) {
    const d = itemById.get(it.id);
    return { slot: it.slot, id: it.id, count: it.count || 1, name: d?.name || `#${it.id}`, kind: d?.kind ?? 1, position: d?.position || 0, icon: d ? d.iconBig ?? d.icon : 0 };
  }
  function detail(r) {
    init(r);
    const inv = r.inventory;
    return {
      ...summary(r),
      head: r.head, sex: r.sex,
      exp: r.exp || 0, expNext: requiredExp(r.level || 1), free: r.free, points: r.points,
      copper: r.copper, gold: r.wallet.gold, locked: r.wallet.locked || 0,
      zhenqi: r.zhenqi, sceneName: scenes.get(r.scene)?.name || '', x: r.x, y: r.y,
      pages: inv.pages,
      worn: inv.slots.filter(it => it.slot < 100).sort((a, b) => a.slot - b.slot).map(itemRow),
      bag: inv.slots.filter(it => it.slot >= 100).sort((a, b) => a.slot - b.slot).map(itemRow),
      skills: Object.entries(r.known).map(([id, k]) => ({ id: Number(id), level: k.level, name: skillById.get(Number(id))?.name || `#${id}` })).sort((a, b) => a.id - b.id),
      learnable: learnable(r).map(s => s.id),
      mounts: r.mounts.list.map(m => ({ id: m.id, horseId: m.horseId, name: mountModels[m.horseId]?.[0] || `#${m.horseId}`, grade: m.grade, quality: m.quality, riding: r.mounts.rideId === m.id, gear: (m.gear || []).map(itemRow) })),
      mountSlots: r.mounts.maxSlot,
      meridian: { tier: r.meridian.tier, qihaiDone: r.meridian.qihai.filter(q => q.done).length, qihaiTotal: r.meridian.qihai.length },
    };
  }

  function bearer(req) {
    const header = String(req.headers.authorization || '');
    return header.startsWith('Bearer ') ? header.slice(7) : '';
  }
  const authorized = given => open || crypto.timingSafeEqual(digest(given), expected);

  async function body(req) {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 65536) throw new AdminError('Dữ liệu quá lớn.'); }
    if (!raw) return {};
    let b;
    try { b = JSON.parse(raw); } catch { throw new AdminError('JSON không hợp lệ.'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AdminError('JSON không hợp lệ.');
    return b;
  }

  // Runs one action on one role, persists it, then refreshes or re-logs the player if online.
  async function act(r, action, b, ip) {
    init(r);
    const ws = online(r), ctx = { roles, grant, relogin: false };
    let message;
    if (action === 'teleport') {
      const scene = int(b.scene, 1, 2 ** 31 - 1, 'Bản đồ');
      if (!scenes.has(scene)) throw new AdminError('Không có bản đồ này.');
      if (ws) { if (!ws.entity || !transfer(ws, scene)) throw new AdminError('Không dịch chuyển được lúc này (đang bay, bị khống chế hoặc chưa vào bản đồ).'); }
      else { const point = landing(scene); if (!point) throw new AdminError('Bản đồ này chưa có điểm đứng hợp lệ.'); Object.assign(r, { scene }, point); }
      message = `Đã dịch chuyển tới ${scenes.get(scene).name} (${r.x}, ${r.y}).`;
    } else if (action === 'kick') {
      if (!ws) throw new AdminError('Nhân vật không online.');
      ctx.relogin = true; message = 'Đã đưa nhân vật ra khỏi game.';
    } else if (action === 'password') {
      if (!validPassword(b.password)) throw new AdminError('Mật khẩu cần 8–128 ký tự.');
      await accounts().setPassword(r.account, await hashPassword(b.password));
      message = `Đã đặt mật khẩu mới cho tài khoản ${r.account}.`;
    } else {
      const spec = ACTIONS[action];
      if (!spec) throw new AdminError('Thao tác không hợp lệ.');
      message = spec.run(r, b, ctx);
      if (!spec.live) ctx.relogin = true;
    }
    save();
    await flush();
    const safe = { ...b }; if ('password' in safe) safe.password = '***';
    log(`[admin] ${ip} ${action} role=${r.id} (${r.name}) ${JSON.stringify(safe)}`);
    if (ws && action !== 'password') {
      if (ctx.relogin) { notice(ws, RELOGIN_NOTICE); kick(ws); message += ' Người chơi đang online đã được đưa ra để vào lại game.'; }
      else if (action !== 'teleport') { refresh(ws); notice(ws, 'Nhân vật vừa được quản trị viên cập nhật.'); }
    }
    return message;
  }

  async function api(req, res, route, ip) {
    const json = (o, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
    if (!allowRemote && !LOOPBACK.test(ip)) return json({ ok: false, error: 'Trang quản trị chỉ mở cho truy cập từ chính máy chủ (localhost).' }, 403);
    if (open && !LOCAL_HOST.test(String(req.headers.host || ''))) return json({ ok: false, error: 'Hãy mở trang quản trị qua http://localhost.' }, 403);
    if (req.headers[HEADER] !== '1') return json({ ok: false, error: 'Thiếu header X-VLCM-Admin.' }, 403);
    const wait = failures.blocked(ip);
    if (wait) { res.setHeader('Retry-After', String(wait)); return json({ ok: false, error: 'Sai mã quá nhiều lần, thử lại sau.' }, 429); }
    const given = bearer(req);
    if (!authorized(given)) {
      if (given) failures.hit(ip); // opening the page without a saved token is not a guess
      return json({ ok: false, error: given ? 'Mã quản trị không đúng.' : 'Cần mã quản trị.' }, 401);
    }
    try {
      if (req.method === 'GET' && route === 'me') return json({ ok: true, open });
      if (req.method === 'GET' && route === 'catalog') return json({ ok: true, ...catalog });
      if (req.method === 'GET' && route === 'roles') {
        const q = String(new URL(req.url, 'http://x').searchParams.get('q') || '').trim().toLowerCase();
        const list = roles().filter(r => !q || String(r.id) === q || r.name.toLowerCase().includes(q) || String(r.account).toLowerCase().includes(q));
        return json({ ok: true, total: list.length, roles: list.slice(0, 200).map(summary) });
      }
      const m = /^roles\/(\d+)(?:\/([a-z-]+))?$/.exec(route);
      const r = m && roles().find(v => v.id === Number(m[1]));
      if (m && !r) return json({ ok: false, error: 'Không tìm thấy nhân vật.' }, 404);
      if (m && req.method === 'GET' && !m[2]) return json({ ok: true, role: detail(r) });
      if (m && req.method === 'POST' && m[2]) {
        const message = await act(r, m[2], await body(req), ip);
        return json({ ok: true, message, role: detail(r) });
      }
      return json({ ok: false, error: 'Không có API này.' }, 404);
    } catch (error) {
      if (error instanceof AdminError) return json({ ok: false, error: error.message }, 400);
      throw error;
    }
  }

  // Returns true when the request belonged to the admin panel.
  async function handle(req, res, p, ip) {
    if (p !== '/admin' && !p.startsWith('/admin/') && !p.startsWith('/admin-api/')) return false;
    if (!enabled) { res.writeHead(404); res.end('Not found'); return true; }
    if (p === '/admin') { res.writeHead(301, { Location: '/admin/' }); res.end(); return true; }
    if (p === '/admin/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(fs.readFileSync(PAGE));
      return true;
    }
    if (p.startsWith('/admin-api/')) { await api(req, res, p.slice(11), ip); return true; }
    res.writeHead(404); res.end('Not found'); return true;
  }

  return { enabled, open, handle, detail };
};
