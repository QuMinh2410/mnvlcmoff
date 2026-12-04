// Login portal API (/lapi/*) in the shape the original client expects (chunk-NP2TEURA `j`):
//   POST register {account,password}            -> {ok, account}
//   POST login {account,password,remember?}     -> {ok, session(32 hex), account:{name}, remember?:{token(64 hex),expires(s)}}
//   POST login {account,token}                  -> same, using a remembered token ({forget:true} when invalid)
//   POST forget {token}  GET servers  POST ticket {server}  GET wallet  POST logout
// A ticket is single-use and short-lived; the game API (/api/login {ticket}) redeems it.
const crypto = require('node:crypto');
const A = require('./accounts.cjs');
const { Limiter } = require('./limiter.cjs');

const REMEMBER_MS = 30 * 24 * 3600 * 1000;
const hex = bytes => crypto.randomBytes(bytes).toString('hex');
// The client only accepts tickets shaped like v1.<16 hex>.<b64url>.<b64url> (chunk-7L5GGQ6D `q`).
// Ours are random and looked up in the ticket store, so the last two parts are just entropy.
const TICKET_LENGTH = 69;
const newTicket = () => `v1.${hex(8)}.${crypto.randomBytes(18).toString('base64url')}.${crypto.randomBytes(18).toString('base64url')}`;

function createPortal({ accounts, sessions, remember, tickets, server, roles, now = Date.now }) {
  const loginByAccount = new Limiter({ limit: 10, windowMs: 15 * 60000, now });
  const loginByIp = new Limiter({ limit: 60, windowMs: 15 * 60000, now });
  const registerByIp = new Limiter({ limit: 5, windowMs: 3600000, now });

  const fail = (status, error, extra = {}) => ({ status, body: { ok: false, error, ...extra } });
  const ok = body => ({ status: 200, body: { ok: true, ...body } });
  const limited = seconds => ({ ...fail(429, `Bạn thử quá nhiều lần, tài khoản tạm khóa. Hãy thử lại sau ${Math.ceil(seconds / 60)} phút.`), retryAfter: seconds });
  const ownsRoles = name => roles().some(r => typeof r.account === 'string' && r.account.toLowerCase() === name);

  async function startSession(name, wantRemember) {
    const session = hex(16);
    await sessions.set(session, name);
    const body = { session, account: { name }, keep: false };
    if (wantRemember) {
      const token = hex(32);
      await remember.set(token, name);
      body.remember = { token, expires: Math.floor((now() + REMEMBER_MS) / 1000) };
    }
    await accounts.touch(name);
    return ok(body);
  }

  async function register(b, ip) {
    const name = A.normalizeName(b.account);
    if (!A.validName(name)) return fail(400, 'Tên tài khoản phải dài 4–32 ký tự, chỉ gồm chữ thường không dấu, số và dấu gạch dưới.');
    if (!A.validPassword(b.password)) return fail(400, `Mật khẩu phải dài ${A.PASSWORD_MIN}–${A.PASSWORD_MAX} ký tự.`);
    if (b.password.toLowerCase().includes(name)) return fail(400, 'Mật khẩu không được chứa tên tài khoản.');
    const wait = registerByIp.blocked(ip);
    if (wait) return { ...fail(429, `Bạn đã đăng ký quá nhiều lần. Hãy thử lại sau ${Math.ceil(wait / 60)} phút.`), retryAfter: wait };
    // Names that already own characters belong to someone, even without a password row.
    if (ownsRoles(name) || await accounts.get(name)) return fail(409, 'Tên tài khoản đã có người dùng.');
    const created = await accounts.create({ name, passwordHash: await A.hashPassword(b.password), createdIp: ip });
    if (!created) return fail(409, 'Tên tài khoản đã có người dùng.');
    registerByIp.hit(ip);
    return ok({ account: { name } });
  }

  // Admin-locked accounts cannot start a session, whichever way they try to log in.
  const LOCKED = 'Tài khoản đã bị khóa. Hãy liên hệ quản trị viên.';
  const locked = account => !!account?.lockedAt;

  async function login(b, ip) {
    const name = A.normalizeName(b.account);
    if (typeof b.token === 'string') {
      const owner = await remember.get(b.token);
      if (!name || owner !== name) return fail(401, 'Phiên đã lưu hết hạn, vui lòng nhập mật khẩu.', { forget: true });
      if (locked(await accounts.get(name))) return fail(403, LOCKED, { forget: true });
      return startSession(name, false);
    }
    if (!name) return fail(400, 'Vui lòng nhập tài khoản.');
    if (typeof b.password !== 'string' || !b.password) return fail(400, 'Vui lòng nhập mật khẩu.');
    const key = name + '|' + ip, wait = Math.max(loginByAccount.blocked(key), loginByIp.blocked(ip));
    if (wait) return limited(wait);
    const account = A.validName(name) && b.password.length <= A.PASSWORD_MAX ? await accounts.get(name) : null;
    const good = account ? await A.verifyPassword(b.password, account.passwordHash) : (await A.burn(b.password), false);
    if (!good) {
      loginByAccount.hit(key); loginByIp.hit(ip);
      if (!account && ownsRoles(name)) return fail(401, 'Tài khoản này chưa đặt mật khẩu. Hãy liên hệ quản trị viên.');
      return fail(401, 'Sai tài khoản hoặc mật khẩu.');
    }
    if (locked(account)) return fail(403, LOCKED);
    loginByAccount.clear(key);
    return startSession(name, b.remember === true);
  }

  async function authed(token) { return typeof token === 'string' ? sessions.get(token) : undefined; }

  // The client only opens a game page given as an absolute URL (chunk-7L5GGQ6D `rt`: server.page / server.http).
  // http is the game API base the client uses to redeem the ticket (S.loginTicket).
  const view = origin => origin ? { ...server, http: origin, page: origin + (server.game || '/choi/') } : server;

  async function handle(route, method, b, token, ip, origin) {
    if (route === 'register' && method === 'POST') return register(b, ip);
    if (route === 'login' && method === 'POST') return login(b, ip);
    if (route === 'forget' && method === 'POST') { if (typeof b.token === 'string') await remember.delete(b.token); return ok({}); }
    if (route === 'resolve' && method === 'POST') {
      // The game page asks which server a ticket belongs to before redeeming it; this does not consume it.
      if (typeof b.ticket !== 'string' || !await tickets.get(b.ticket)) return fail(401, 'Vé vào máy chủ đã hết hạn, hãy chọn máy chủ lại.');
      return ok({ server: view(origin) });
    }
    const name = await authed(token);
    if (route === 'logout' && method === 'POST') { if (name) await sessions.delete(token); return ok({}); }
    if (!name) return fail(401, 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    // A session opened before the lock must not keep working.
    if (locked(await accounts.get(name))) { await sessions.delete(token); return fail(403, LOCKED); }
    if (route === 'servers' && method === 'GET') {
      const own = roles().filter(r => r.account === name).map(r => ({ id: r.id, name: r.name, level: r.level, party: r.party }));
      return ok({ servers: [{ ...view(origin), roles: own }], last: server.id, notice: '' });
    }
    if (route === 'ticket' && method === 'POST') {
      if (b.server !== undefined && Number(b.server) !== server.id) return fail(404, 'Máy chủ không tồn tại.');
      const ticket = newTicket();
      await tickets.set(ticket, name);
      return ok({ ticket, server: view(origin) });
    }
    if (route === 'wallet' && method === 'GET') return ok({ enabled: false });
    return fail(404, 'unknown route');
  }
  return { handle };
}
module.exports = { createPortal, newTicket, TICKET_LENGTH };
