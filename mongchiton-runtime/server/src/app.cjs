const http = require("http"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const { WebSocketServer } = require("ws");
const ROOT = path.resolve(__dirname, "../.."),
  CDN = path.join(ROOT, "client/cdn-mct.tepaylink.vn/h5"),
  WEB = path.join(ROOT, "client/h5.mongchiton.vn");
// OFFLINE=1: never contact the original CDN; a file missing from the mirror is a 404 (fill the
// mirror with server/scripts/fetch-assets.cjs). Default: fetch it once and cache it in the mirror.
const OFFLINE = process.env.OFFLINE === "1";
// Every MISS and every on-demand CDN fetch is remembered (batched writes, docs/ASSET-AUDIT.md).
const cdnMisses = require("./assets/miss-log.cjs").fromEnv();
const config = require("./config/index.cjs");
const { Budget } = require("./network/budget.cjs");
const { Sessions } = require("./session/sessions.cjs");
const { metrics, health } = require("./monitoring/metrics.cjs");
let draining = false;
const owners = new Map();
let sessions = new Sessions(config.sessionTtlMs);
// Portal sessions (32 hex), remembered logins (64 hex, 30 days) and single-use game tickets (2 min).
let portalSessions = new Sessions(config.sessionTtlMs, 10000, { tokenLength: 32 });
let rememberTokens = new Sessions(30 * 24 * 3600 * 1000, 50000, { tokenLength: 64 });
const { newTicket, TICKET_LENGTH } = require("./auth/portal.cjs");
let tickets = new Sessions(120000, 10000, { tokenLength: TICKET_LENGTH });
let portal;
const registerPage = path.join(__dirname, "../public/dang-ky.html");
// The original portal's "Đăng ký" button points at the publisher's site; serve ours instead.
const { encodeLiteral } = require("./auth/client-strings.cjs");
const REGISTER_LINK = [encodeLiteral("https://id.tpl.vn/register?utm_source=MCT"), encodeLiteral("/dang-ky/")];
// Exact-string patches applied to mirrored client files at serve time (CLIENT_PATCHES=0 disables).
const clientPatches = require("./client-patches.cjs").createPatcher();
// Monster speech tables: merged data/mobtalk.json (+ mobs.json without its talks), re-encrypted with
// the client's resenc key (MOBTALK_EXTRA=0 or CLIENT_PATCHES=0 serves the originals). docs/MOBTALK.md.
const mobtalk = require("./mobtalk.cjs").createMobtalk();
// Public origin of this request (behind nginx: Host + X-Forwarded-Proto). The client only
// accepts absolute URLs for the portal and game page links.
function publicOrigin(req) {
  const host = String(req.headers.host || "");
  if (!/^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-fA-F:]+\](:\d{1,5})?$/.test(host)) return "";
  return (req.headers["x-forwarded-proto"] === "https" ? "https://" : "http://") + host;
}
function clientIp(req) {
  const remote = req.socket.remoteAddress || "";
  const proxied = /^(::ffff:)?127\.0\.0\.1$|^::1$/.test(remote) && req.headers["x-real-ip"];
  return String(proxied || remote).slice(0, 45);
}
const clients = new Set();
let sqlStore;
const store = process.env.STATE_FILE || path.join(__dirname, "../storage/state.json");
let db = !process.env.MYSQL_URL && fs.existsSync(store)
  ? JSON.parse(fs.readFileSync(store))
  : { roles: [], next: 100001 };
const { Checkpoint } = require("./persistence/checkpoint.cjs");
const checkpoint = new Checkpoint(store, () => db, {
  intervalMs: config.saveIntervalMs,
  onError: (error) => { console.error("checkpoint", error.code || "failed"); },
});
function save() { checkpoint.dirty(); }
// The one place a character is born, shared by /api/role/create and the admin panel.
function createRole({ account, name, party, head, sex }) {
  const role = {
    id: db.next++,
    name: String(name || "Thiếu Hiệp").slice(0, 24),
    party: party || 1,
    head: head || 10,
    sex: sex || 0,
    body: 158,
    level: 1,
    scene: 20001,
    x: 85,
    y: 92,
    account: account || "local",
  };
  db.roles.push(role);
  return role;
}
function removeRole(role) {
  db.roles = db.roles.filter((r) => r !== role);
}
// Scenes: the 144 of the mirrored build 7c1bebf98598 are authoritative; an optional additive layer
// (the newer build 29ee050459b0's extra scenes) is loaded only if its directory exists and may only
// ADD scene ids, never change an existing one. SCENE_LAYER_DIR overrides the layer path ("" disables
// it); SCENE_MAP_LAYER_DIR overrides the matching terrain dir. See docs/BUILD-29ee050459b0.md.
const { loadScenes } = require("./world/scene-layers.cjs");
const SCENE_LAYER_DIR =
  process.env.SCENE_LAYER_DIR ??
  path.join(ROOT, "resolved-data/scene-29ee050459b0");
const SCENE_MAP_LAYER_DIR =
  process.env.SCENE_MAP_LAYER_DIR ??
  path.join(ROOT, "resolved-data/map-29ee050459b0");
const sceneLayerDirs =
  SCENE_LAYER_DIR && fs.existsSync(SCENE_LAYER_DIR) ? [SCENE_LAYER_DIR] : [];
const sceneMapLayerDirs =
  SCENE_MAP_LAYER_DIR && fs.existsSync(SCENE_MAP_LAYER_DIR)
    ? [SCENE_MAP_LAYER_DIR]
    : [];
const { scenes } = loadScenes(
  path.join(ROOT, "resolved-data/scene"),
  sceneLayerDirs,
);
const secretChamber = require("./gameplay/secret-chamber.cjs");
secretChamber.applyScenes(scenes);
const resourceFile = path.join(__dirname, "../config/resources.json");
const resourceConfig = () =>
  fs.existsSync(resourceFile)
    ? JSON.parse(fs.readFileSync(resourceFile))
    : undefined;
const sv = {
  state: "open",
  id: 1000,
  no: 1,
  name: "Local",
  label: "S1",
  status: 1,
  load: 1,
  recommended: true,
  url: "/choi/",
  game: "/choi/",
  http: "",
  ws: "/ws",
};
async function session(account) {
  let token = crypto.randomBytes(24).toString("hex");
  await sessions.set(token, account);
  return token;
}
const server = http.createServer(async (req, res) => {
  try {
    let u = new URL(req.url, "http://localhost"),
      p = u.pathname;
    function json(o, status = 200) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(o));
    }
    if (p === "/healthz") return json({ ...health(clients.size, draining), storage: { database: sqlStore ? "mysql" : "json", sessions: process.env.REDIS_URL ? "redis" : "memory" }, instances: world.instances.size, persistence: { dirtyRevision: checkpoint.revision, savedRevision: checkpoint.saved, error: checkpoint.lastError } }, draining || checkpoint.lastError ? 503 : 200);
    if (draining) return json({ ok: false, error: "unavailable" }, 503);
    if (await admin.handle(req, res, p, clientIp(req))) return;
    if (p.endsWith("vlcm.client.json"))
      return json({
        api: "/lapi",
        assets: "/cdn",
        portal: (publicOrigin(req) || "") + "/",
        game: "/choi/",
        version: "7c1bebf98598",
        ws: "/ws",
        frameOrigins: [],
      });
    // Client performance beacons (main.js `gz`): accepted and dropped.
    if (p === "/debug/client-perf") { res.writeHead(204); return res.end(); }
    if (p === "/dang-ky" || p === "/dang-ky/" || p === "/register" || p === "/register/") {
      if (!p.endsWith("/")) { res.writeHead(301, { Location: p + "/" }); return res.end(); }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "same-origin",
      });
      return res.end(fs.readFileSync(registerPage));
    }
    if (p === "/luclong-hud.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" });
      return res.end(fs.readFileSync(path.join(__dirname, "../public/luclong-hud.js")));
    }
    if (p.startsWith("/api/") || p.startsWith("/lapi/")) {
      let raw = "";
      for await (const c of req) {
        raw += c;
        if (raw.length > 65536) return json({ ok: false }, 413);
      }
      const portalRoute = p.startsWith("/lapi/") ? p.slice(6) : null;
      if (req.method !== "POST" && !(portalRoute && req.method === "GET")) return json({ ok: false, error: "method" }, 405);
      let b;
      try { b = raw ? JSON.parse(raw) : {}; } catch { return json({ ok: false, error: "json" }, 400); }
      if (!b || typeof b !== "object" || Array.isArray(b)) return json({ ok: false }, 400);
      const bearer = req.headers.authorization?.replace("Bearer ", "");
      if (portalRoute) {
        const result = await portal.handle(portalRoute, req.method, b, bearer, clientIp(req), publicOrigin(req));
        if (result.retryAfter) res.setHeader("Retry-After", String(result.retryAfter));
        return json(result.body, result.status);
      }
      let a = await sessions.get(b.token || bearer);

      if (p.endsWith("/login")) {
        // Players arrive with a portal ticket. Name-only login exists for tests and offline dev (OPEN_LOGIN=1).
        a = typeof b.ticket === "string" ? await tickets.take(b.ticket) : config.openLogin ? b.account : undefined;
        if (!a && b.ticket === undefined && !config.openLogin) return json({ ok: false, error: "Vui lòng đăng nhập bằng tài khoản và mật khẩu." }, 401);
        if (typeof a !== "string" || !a.trim() || a.length > 128) return json({ ok: false, error: b.ticket !== undefined ? "Vé vào máy chủ đã hết hạn, hãy chọn máy chủ lại." : "account" }, b.ticket !== undefined ? 401 : 400);
        let token = await session(a);
        return json({
          ok: true,
          res: resourceConfig(),
          token,
          session: token,
          account: a,
          channels: [sv],
          servers: [sv],
          roles: db.roles.filter((r) => r.account === a),
          channel: 1000,
          server: 1000,
          ws: "/ws",
        });
      }
      if (p.endsWith("/servers"))
        return json({ ok: true, servers: [sv], last: 1000 });
      if (!a && !p.endsWith("/random-name")) return json({ ok: false, error: "session" }, 401);
      if (p.endsWith("/ticket"))
        { const ticket = newTicket(); await tickets.set(ticket, a); return json({ ok: true, ticket, server: sv }); }
      if (p.endsWith("/role/list"))
        return json({
          ok: true,
          roles: db.roles.filter((r) => r.account === (a || "local")),
        });
      if (p.endsWith("/random-name"))
        return json({ ok: true, name: "Thiếu Hiệp" + db.next });
      if (p.endsWith("/role/create")) {
        const role = createRole({ account: a || "local", name: b.name, party: b.party, head: b.head, sex: b.sex });
        save();
        await checkpoint.flush();
        return json({
          ok: true,
          role,
          roles: db.roles.filter((r) => r.account === role.account),
        });
      }
      if (p.endsWith("/channel/select") || p.endsWith("/session/resume"))
        return json({
          ok: true,
          token: b.token,
          channel: sv,
          server: sv,
          ws: "/ws",
          roles: db.roles.filter((r) => r.account === (a || "local")),
        });
      if (p.startsWith("/api/luclong/")) {
        const liveWs = [...clients].find((c) => c.ready && c.role && c.role.account === a);
        const role = liveWs?.role || db.roles.find((r) => r.account === a);
        if (!role) return json({ ok: false, error: "Chưa có nhân vật cho tài khoản này." }, 404);
        gameplay.init(role);
        const act = p.slice("/api/luclong/".length);
        const syncLive = () => {
          save();
          if (liveWs) {
            gameplay.sheet(liveWs);
            gameplay.self(liveWs);
            gameplay.state(liveWs);
            gameplay.inventory.snapshot(liveWs);
            gameplay.lucLong.open(liveWs);
          }
        };
        if (act === "state") {
          return json({ ok: true, roleName: role.name, breakdown: gameplay.lucLong.breakdown(role) });
        }
        if (act === "unlock") {
          const resUnlock = gameplay.lucLong.unlock(role, String(b.kind || ""), Number(b.index));
          if (resUnlock.ok) syncLive();
          return json({ ...resUnlock, breakdown: gameplay.lucLong.breakdown(role) });
        }
        if (act === "upgrade") {
          const resUp = gameplay.lucLong.upgrade(role, String(b.kind || ""), Number(b.index), { safe: b.safe === true });
          if (resUp.ok) syncLive();
          return json({ ...resUp, breakdown: gameplay.lucLong.breakdown(role) });
        }
        if (act === "bind") {
          const resBind = gameplay.lucLong.bindSlot(role, String(b.kind || ""), Number(b.index), Number(b.slot));
          if (resBind.ok) syncLive();
          return json({ ...resBind, breakdown: gameplay.lucLong.breakdown(role) });
        }
        if (act === "cast") {
          const resCast = gameplay.castLucLong(liveWs, String(b.kind || ""), Number(b.index));
          return json(resCast);
        }
        return json({ ok: false, error: "unknown luclong action" }, 404);
      }
      if (p.startsWith("/api/extra/")) {
        const liveWs = [...clients].find((c) => c.ready && c.role && c.role.account === a);
        const role = liveWs?.role || db.roles.find((r) => r.account === a);
        if (!role) return json({ ok: false, error: "Chưa có nhân vật cho tài khoản này." }, 404);
        gameplay.init(role);
        const [, , , sys, act] = p.split("/");
        const syncLive = () => {
          save();
          if (liveWs) {
            gameplay.sheet(liveWs);
            gameplay.self(liveWs);
            gameplay.state(liveWs);
            gameplay.inventory.snapshot(liveWs);
          }
        };
        if (sys === "thienphu") {
          let out = { ok: true };
          if (act === "refresh") out = gameplay.thienPhu.doRefresh(role);
          else if (act === "guess") out = gameplay.thienPhu.doGuess(role);
          else if (act === "claim") out = gameplay.thienPhu.doClaim(role);
          else if (act !== "state") return json({ ok: false, error: "unknown thienphu action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.thienPhu.summary(role) });
        }
        if (sys === "honhoan") {
          let out = { ok: true };
          if (act === "up") out = gameplay.honHoan.doUp(role);
          else if (act === "break") out = gameplay.honHoan.doBreak(role, b.guard === true);
          else if (act === "pick") out = gameplay.honHoan.doPick(role, Number(b.skill || 0));
          else if (act !== "state") return json({ ok: false, error: "unknown honhoan action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.honHoan.summary(role) });
        }
        if (sys === "yuanpan") {
          let out = { ok: true };
          if (act === "spin") out = gameplay.yuanpan.doSpin(role, Number(b.mode || 0));
          else if (act === "claim") out = gameplay.yuanpan.doClaim(role);
          else if (act !== "state") return json({ ok: false, error: "unknown yuanpan action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.yuanpan.summary(role) });
        }
        if (sys === "doiphai") {
          let out = { ok: true };
          if (act === "change") out = gameplay.doiPhai.doChange(role, Number(b.party || 0));
          else if (act !== "state") return json({ ok: false, error: "unknown doiphai action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.doiPhai.summary(role) });
        }
        if (sys === "martial") {
          let out = { ok: true };
          if (act === "up") out = gameplay.martialArts.doUpgrade(role, String(b.sub || ""), Number(b.id || 0));
          else if (act === "max") out = gameplay.martialArts.doUpgradeMax(role, String(b.sub || ""), Number(b.id || 0));
          else if (act !== "state") return json({ ok: false, error: "unknown martial action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.martialArts.summary(role) });
        }
        if (sys === "meiren") {
          let out = { ok: true };
          if (act === "recruit") out = gameplay.meiren.doRecruit(role, Number(b.id || 0));
          else if (act === "star") out = gameplay.meiren.doStarUp(role, Number(b.id || 0));
          else if (act === "deploy") out = gameplay.meiren.doDeploy(role, Number(b.id || 0));
          else if (act === "recall") out = gameplay.meiren.doRecall(role);
          else if (act === "recruitAll") out = gameplay.meiren.doRecruitAll(role);
          else if (act !== "state") return json({ ok: false, error: "unknown meiren action" }, 404);
          if (act !== "state" && out.ok) {
            syncLive();
            if (liveWs) syncMeirenEntity(liveWs);
          }
          return json({ ...out, data: gameplay.meiren.summary(role) });
        }
        if (sys === "realdragon") {
          let out = { ok: true };
          if (act === "open") out = gameplay.realDragon.doOpen(role, Number(b.id || 0));
          else if (act === "openMeridian") out = gameplay.realDragon.doOpenMeridian(role, Number(b.id || 0));
          else if (act === "openAll") out = gameplay.realDragon.doOpenAll(role);
          else if (act !== "state") return json({ ok: false, error: "unknown realdragon action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.realDragon.summary(role) });
        }
        if (sys === "collection") {
          let out = { ok: true };
          if (act === "complete") out = gameplay.shouji.doComplete(role, Number(b.id || 0), b.quick === true);
          else if (act === "completeAll") out = gameplay.shouji.doCompleteAll(role);
          else if (act === "claimRank") {
            out = gameplay.rankAwards.doClaim(role, db.roles, String(b.board || ""), {
              powerFn: (x) => gameplay.power(x),
              reward: (x, exp, copper) => require("./gameplay/progression.cjs").reward(x, exp, copper),
              grant: (x, id, n) => gameplay.inventory.grant(x, id, n),
            });
          } else if (act !== "state") return json({ ok: false, error: "unknown collection action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({
            ...out,
            data: {
              shouji: gameplay.shouji.summary(role),
              rankAwards: gameplay.rankAwards.summary(role, db.roles, (x) => gameplay.power(x)),
            },
          });
        }
        if (sys === "chibang") {
          let out = { ok: true };
          if (act === "up") out = gameplay.chibang.doUpgrade(role);
          else if (act === "max") out = gameplay.chibang.doUpgradeMax(role);
          else if (act === "branch") out = gameplay.chibang.doSwitchBranch(role, String(b.branch || ""));
          else if (act === "fly") out = gameplay.chibang.doToggleFly(role);
          else if (act !== "state") return json({ ok: false, error: "unknown chibang action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.chibang.summary(role) });
        }
        if (sys === "fabao") {
          let out = { ok: true };
          if (act === "unlock") out = gameplay.fabao.doUnlock(role, Number(b.id || 0));
          else if (act === "up") out = gameplay.fabao.doCultivate(role, Number(b.id || 0));
          else if (act === "max") out = gameplay.fabao.doCultivateMax(role, Number(b.id || 0));
          else if (act === "equip") out = gameplay.fabao.doEquip(role, Number(b.id || 0));
          else if (act === "charge") out = gameplay.fabao.doChargeLingli(role, Number(b.amount || 50000));
          else if (act !== "state") return json({ ok: false, error: "unknown fabao action" }, 404);
          if (act !== "state" && out.ok) syncLive();
          return json({ ...out, data: gameplay.fabao.summary(role) });
        }
        return json({ ok: false, error: "unknown extra system" }, 404);
      }
      return json({ ok: false, error: "unknown route" }, 404);
    }
    if (p.includes("/data/scene/")) {
      let s = scenes.get(Number(path.basename(p, ".json")));
      if (s) return json(s);
    }
    let rel = p.startsWith("/cdn/") ? p.slice(5) : null,
      base = rel !== null ? CDN : WEB;
    let file = path.resolve(base, "." + (rel !== null ? "/" + rel : p));
    if (!file.startsWith(base + path.sep) && file !== base) {
      res.writeHead(403);
      return res.end();
    }
    if (p.endsWith("/")) file = path.join(file, "index.html");
    else if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      res.writeHead(301, { Location: p + "/" + (u.search || "") });
      return res.end();
    }
    if (!fs.existsSync(file) && p.startsWith("/data/"))
      file = path.join(CDN, p);
    if (!fs.existsSync(file) && rel?.startsWith("rese/")) {
      const versioned = path.join(CDN, "v/7c1bebf98598", rel);
      if (fs.existsSync(versioned)) file = versioned;
    }
    if (!fs.existsSync(file) && rel !== null && !OFFLINE) {
      let upstream = await fetch("https://cdn-mct.tepaylink.vn/h5/" + rel, {
        signal: AbortSignal.timeout(15000),
      });
      if (upstream.ok) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(await upstream.arrayBuffer()));
        cdnMisses.record(rel, "fetched");
      }
    }
    if (!fs.existsSync(file)) {
      console.log("MISS", p);
      if (rel !== null) cdnMisses.record(rel, "miss");
      res.writeHead(404);
      return res.end("Not found");
    }
    // A table this server re-encrypted (src/mobtalk.cjs) replaces the mirrored bytes.
    const generated = file.startsWith(CDN + path.sep) ? mobtalk.serve(path.relative(CDN, file).split(path.sep).join("/")) : null;
    let data = generated ? generated.data : fs.readFileSync(file),
      ext = path.extname(file);
    const mime = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".json": "application/json",
      ".css": "text/css",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".webp": "image/webp",
      ".svg": "image/svg+xml",
      ".webmanifest": "application/manifest+json",
    };
    let etag = generated ? generated.etag : null;
    if ([".html", ".js", ".css", ".json"].includes(ext)) {
      let text = data
        .toString()
        .replaceAll("https://cdn-mct.tepaylink.vn/h5", "/cdn")
        .replaceAll("https://h5.mongchiton.vn", "")
        .replaceAll(REGISTER_LINK[0], REGISTER_LINK[1]);
      if (file.startsWith(CDN + path.sep))
        ({ text, etag } = clientPatches.apply(path.relative(CDN, file).split(path.sep).join("/"), text));
      if (ext === ".html" && p.startsWith("/choi") && text.includes("</body>"))
        text = text.replace("</body>", '<script src="/luclong-hud.js" defer></script></body>');
      data = Buffer.from(text);
    }
    // A patched file must never be served from a cache that holds the unpatched copy (or an older
    // patch set): revalidate every time, against an ETag of the patched bytes.
    const headers = { "Content-Type": mime[ext] || "application/octet-stream" };
    if (etag) {
      Object.assign(headers, { "Cache-Control": "no-cache", ETag: etag });
      if (req.headers["if-none-match"] === etag) {
        res.writeHead(304, headers);
        return res.end();
      }
    }
    res.writeHead(200, headers);
    res.end(data);
  } catch (e) {
    console.error(e);
    res.writeHead(500);
    res.end("Server error");
  }
});
const { Writer, frames, validate } = require("./network/codec.cjs");
function send(ws, id, fn = () => {}) {
  if (ws.readyState !== 1) return;
  if (ws.bufferedAmount > config.maxBufferedBytes) { metrics.backpressure++; ws.close(1013, "Slow consumer"); return; }
  const w = new Writer();
  w.u16(0).i32(id); fn(w);
  const b = w.bytes();
  if (b.length > 65535) throw Error("outgoing frame length");
  b.writeUInt16BE(b.length);
  metrics.packetsOut++; ws.send(b);
}
function enter(ws) {
  ws.ready = false;
  let r = ws.role;
  send(ws, 102, (w) => w.i32(r.scene).i16(r.x).i16(r.y).u8(0));
}
const { World } = require("./world/world.cjs");
const world = new World({
  enter: (peer, entity) => { send(peer, 103, w => { w.u16(1); entity.write(w); }); gameplay.effects.snapshot(peer, entity); gameplay.jump.snapshot(peer, entity); },
  leave: (peer, entity) => send(peer, 104, w => w.u16(1).u32(entity.id)),
});
const collision = new (require("./map/collision.cjs").CollisionMaps)(scenes,path.join(ROOT,"resolved-data/map"),sceneMapLayerDirs);
// Move-speed guard: bounds the walk rate to the player's server-known move speed (gameplay.movementSpeed,
// read lazily so it sees mounts/slow). walk-guard repositions anything faster. docs/PROTOCOL-MOVE-SPEED.md.
const speedGuard = require("./movement/move-speed-guard.cjs").createSpeedGuard({ speed: ws => gameplay.movementSpeed(ws) });
const walkGuard = require("./movement/walk-guard.cjs").createWalkGuard({ collision, send, speedGuard });
// Dead-actor packet policy: while a player is dead, gameplay mutations are rejected. docs/PROTOCOL-DEAD-ACTOR.md.
const deadPolicy = require("./gameplay/dead-policy.cjs")({ send });
const gameplay = require("./gameplay/gameplay.cjs")({ send, clients, save, world, collision, scenes, roles:()=>db.roles, trainingDummy: process.env.TRAINING_DUMMY === "1", transfer: transferScene, landing: landingPoint, createRole });
// Walkable tile nearest the scene's first NPC (or its centre): where transfers and town revives land.
function landingPoint(sceneId) {
  const dest=scenes.get(sceneId),map=collision.maps.get(sceneId);
  if(!dest||!map)return null;
  const origin=dest.npcs?.[0]||{x:Math.floor(dest.w/2),y:Math.floor(dest.h/2)};
  for(let radius=0;radius<=30;radius++)for(let dx=-radius;dx<=radius;dx++)for(let dy=-radius;dy<=radius;dy++){
    const x=origin.x+dx,y=origin.y+dy;
    if(x>=0&&y>=0&&x<dest.w&&y<dest.h&&!map.solid(x,y))return {x,y};
  }
  return null;
}
function removeMeirenEntity(ws) {
  if (ws?.meirenEntity) {
    world.remove(ws.meirenEntity);
    ws.meirenEntity = null;
  }
}
function syncMeirenEntity(ws) {
  if (!ws || !ws.ready || !ws.role || !ws.entity) return;
  removeMeirenEntity(ws);
  const comp = gameplay.meiren.activeCompanion(ws.role);
  if (!comp) return;
  const r = ws.role;
  const scene = scenes.get(r.scene);
  const mx = Math.min((scene?.w || 200) - 2, Math.max(1, (r.x || 10) + 1));
  const my = r.y || 10;
  const entId = 95000000 + (r.id % 1000000);
  const ent = {
    id: entId,
    scene: r.scene,
    place: ws.entity.place,
    x: mx,
    y: my,
    write: (w) =>
      w.u32(entId).u8(3).str(comp.name).i32(comp.id).i32(comp.model)
        .u8(0).u16(r.level || 1).i16(ent.x).i16(ent.y).u8(0)
        .i32(100).i32(100).u8(0).u8(0).u16(0),
  };
  ws.meirenEntity = ent;
  world.add(ent);
}
function moveMeirenEntity(ws, px, py) {
  if (!ws?.meirenEntity || !ws.role) return;
  const ent = ws.meirenEntity;
  const scene = scenes.get(ws.role.scene);
  const nx = Math.min((scene?.w || 200) - 2, Math.max(1, px + 1));
  const ny = py;
  if (ent.x === nx && ent.y === ny) return;
  world.move(ent, nx, ny);
  for (const peer of world.observers(ent)) {
    if (!peer.isBot) send(peer, 106, (w) => w.u32(ent.id).i16(nx).i16(ny).u8(0));
  }
}
function transferScene(ws,sceneId) {
  if(gameplay.effects.blocked(ws.entity)||gameplay.jump.flying(ws))return false;
  const point=landingPoint(sceneId);
  if(!point)return false;
  gameplay.meditation.stop(ws);gameplay.auto.stop(ws);gameplay.jump.stop(ws);
  removeMeirenEntity(ws);
  world.remove(ws.entity);ws.entity=null;ws.itemShop=null;
  Object.assign(ws.role,{scene:sceneId,...point});enter(ws);return true;
}
const titles = require("./gameplay/titles.cjs")({send,roles:()=>db.roles,clients,save});
const titleTimer=setInterval(()=>titles.sync(),2000);titleTimer.unref();
const ranking = require("./gameplay/ranking.cjs")({send, roles:()=>db.roles, clients, writeItem:gameplay.inventory.writeItem, power:r=>gameplay.power(r)});
const appearance=require("./gameplay/appearance.cjs");
let accounts;
const admin = require("./admin/http.cjs")({
  token: config.adminToken, allowRemote: config.adminRemote, local: config.adminLocal,
  roles: () => db.roles, save, flush: () => checkpoint.flush(), scenes,
  init: r => gameplay.init(r), grant: (r, id, count) => gameplay.inventory.grant(r, id, count),
  stats: r => gameplay.stats(r), power: r => gameplay.power(r), moveSpeed: r => gameplay.movementSpeed({ role: r }),
  online: r => { const ws = owners.get(r.id); return ws?.readyState === 1 ? ws : null; },
  // Same packets the game sends after a purchase or an equipment change.
  // Re-push every piece of state the client holds, so an admin edit lands in a running game instead
  // of kicking the player out to reload it. Each call here is the same state push the subsystem
  // already makes when the player changes that thing themselves, so none of it is new behaviour.
  refresh: ws => {
    const r = ws.role;
    gameplay.self(ws); gameplay.sheet(ws); gameplay.resources(ws);
    send(ws, 614, w => w.u16(gameplay.movementSpeed(ws)));
    gameplay.inventory.snapshot(ws); gameplay.inventory.body(ws); gameplay.inventory.wallet(ws);
    gameplay.state(ws);                                  // 211/1212: known skills and their levels
    send(ws, 1211, w => w.u8(r.head));                   // head avatar, as packet 1200 answers in game
    gameplay.meridian.login(ws);
    gameplay.mounts.login(ws);
    gameplay.tasks.sync(ws);
    gameplay.guild.login(ws);
    gameplay.jump.state(ws);                             // Ấn Lăng Ba and the jump pool
    for (const m of [gameplay.weapon, gameplay.dugu, gameplay.dck, gameplay.gl18, gameplay.dantian, gameplay.jingjie,
      gameplay.tuteng, gameplay.prestige, gameplay.mentor, gameplay.wedding,
      gameplay.arena, gameplay.huashan, gameplay.flying, gameplay.amulet, gameplay.feast, gameplay.luckycard,
      gameplay.doiPhai, gameplay.honHoan, gameplay.lucLong, gameplay.thienPhu, gameplay.yuanpan, gameplay.vanBao,
      gameplay.welfare, gameplay.achievements]) m.login(ws);
    const look = w => { w.u32(r.id); appearance.write(w, r); };
    if (ws.entity) for (const peer of world.observers(ws.entity)) send(peer, 116, look);
    else send(ws, 116, look);
  },
  notice: (ws, text) => send(ws, 112, w => w.u8(1).str(text)),
  kick: ws => ws.close(4000, "Admin update"),
  transfer: transferScene, landing: landingPoint, accounts: () => accounts,
  createRole, removeRole,
  worldBoss: gameplay.worldBoss,
  playerBots: () => playerBots,
});
if (config.adminToken && !admin.enabled) console.warn("ADMIN_TOKEN ngắn hơn 16 ký tự: trang quản trị bị tắt");
if (config.adminLocal && config.adminRemote) console.warn("ADMIN_LOCAL=1 bị bỏ qua khi có ADMIN_REMOTE=1: trang quản trị cần ADMIN_TOKEN");
function writeEntity(w, r) {
  const [hp, maxHp] = gameplay.pvp.vitals(r);
  w.u32(r.id)
    .u8(1)
    .str(r.name)
    .i32(0)
    .i32(r.body)
    .u8(r.sex)
    .u16(r.level)
    .i16(r.x)
    .i16(r.y)
    .u8(0)
    .i32(hp)
    .i32(maxHp)
    .u8(hp <= 0 ? 1 : 0); // dead flag: a fallen player enters AOI as a corpse
  appearance.write(w,r).u16(0);
}
const playerBots = require("./gameplay/player-bots.cjs")({
  send, clients, world, collision, scenes, gameplay, writeEntity,
  landing: landingPoint, worldBoss: gameplay.worldBoss,
});
gameplay.setBotHooks({
  onBotHurt: (botId, attackerId) => playerBots.onBotHurt(botId, attackerId),
  onBossSpawn: (row) => playerBots.onBossSpawn(row),
  onBossKilled: (row, killer) => playerBots.onBossKilled(row, killer),
  getBotRoles: () => playerBots.roles(),
  onBotSold: (owner, buyer, entry) => playerBots.onBotSold(owner, buyer, entry),
});
if (config.playerBots) playerBots.start();
const worldBossTimer = setInterval(() => {
  try { gameplay.worldBoss.tick(); } catch (e) { console.error("world boss tick", e.message); }
  try { playerBots.tick(); } catch (e) { console.error("player bots tick", e.message); }
}, 500);
worldBossTimer.unref();
const autoTimer=setInterval(()=>{for(const ws of clients){if(ws.isBot)continue;try{gameplay.tick(ws);gameplay.auto.tick(ws)}catch(e){console.error('auto tick',e.message);ws.auto=null}}},25);
autoTimer.unref();
// Monster speech bubbles (S825 MonsterSay) for what each player can see; rate and caps in the module.
const mobSpeech = require("./gameplay/mob-speech.cjs")({ send, world, table: mobtalk.table });
const mobSpeechTimer = setInterval(() => { for (const ws of clients) { if (ws.isBot) continue; try { mobSpeech.tick(ws); } catch (e) { console.error("mob speech", e.message); } } }, 500);
mobSpeechTimer.unref();
const pingTimer = setInterval(() => {
  for (const peer of clients)
    if (peer.role && !peer.isBot) send(peer, 10002, (w) => w.f64(Date.now()).u16(0));
}, 5000);
pingTimer.unref();
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 65536 });
wss.on("connection", (ws) => {
  if (draining || clients.size >= config.maxConnections) { ws.close(1013, "Unavailable"); return; }
  ws.budget = new Budget(config.packetRate, config.packetBurst);
  clients.add(ws);
  ws.on("error", console.error);
  ws.on("close", () => {
    clients.delete(ws);
    if(ws.role)gameplay.social.logout(ws);
    if(ws.role)for(const m of [gameplay.mentor,gameplay.wedding,gameplay.arena,gameplay.huashan])m.logout(ws);
    if(ws.role)gameplay.questSpawns.logout(ws);
    gameplay.meditation.stop(ws);
    gameplay.jump.stop(ws);
    gameplay.death.stop(ws);
    if (ws.role && owners.get(ws.role.id) === ws) {
      owners.delete(ws.role.id);
      removeMeirenEntity(ws);
      if (ws.entity) world.remove(ws.entity);
    }
    if (ws.role) { save(); checkpoint.flush().catch(error => console.error("logout save", error.code || "failed")); }
  });
  let pending = 0, pendingBytes = 0, processing = Promise.resolve();
  ws.on("message", (data, isBinary) => {
    if (pending >= 64 || pendingBytes + data.length > 131072) { ws.close(1008, "Command queue full"); return; }
    pending++; pendingBytes += data.length;
    processing = processing.then(async () => {
    try {
      if (draining || ws.readyState !== 1) return;
      if (!isBinary) throw Error("binary required");
      const batch = frames(data);
      if (!ws.budget.take(batch.length)) { metrics.rateLimited++; ws.close(1008, "Rate limit"); return; }
      for (const { id, body: b } of batch) {
        validate(id, b);
        metrics.packetsIn++;
        let p = 0;
        const str = () => {
          let n = b.readUInt16BE(p);
          p += 2;
          let v = b.toString("utf8", p, p + n);
          p += n;
          return v;
        };

        if (id === 1) {
          p = 2;
          let token = str(),
            rid = b.readInt32BE(p);
          let r = db.roles.find((r) => r.id === rid);
          if (!r || await sessions.get(token) !== r.account) {
            ws.close(1008, "Invalid session");
            return;
          }
          const expires = await sessions.expiresAt(token);
          if (ws.readyState !== 1) return;
          if (expires <= Date.now()) { ws.close(1008, "Session expired"); return; }
          if (ws.role || owners.has(r.id)) { ws.close(1008, "Role already connected"); return; }
          owners.set(r.id, ws);
          ws.sessionToken = token;
          ws.sessionExpires = expires;
          if (r.body === 1) r.body = 158;
          ws.role = r;
          send(ws, 101, (w) =>
            w.u32(r.id).str(r.name).u8(r.sex).i32(r.body).f64(Date.now()).u8(0),
          );
          delete r.meditating;
          gameplay.init(r);
          gameplay.death.login(r);
          gameplay.instances.login(r);
          gameplay.self(ws);
          gameplay.sheet(ws);
          gameplay.catalog(ws);
          gameplay.inventory.login(ws);
          enter(ws);
          continue;
        }
        let r = ws.role;
        if (!r) { ws.close(1008, "Login required"); return; }
        if (Date.now() >= ws.sessionExpires) { ws.close(1008, "Session expired"); return; }
        // The client may still send movement/portal packets during its predicted
        // flight. Ignore them: S107 would cancel the animation and snap the camera.
        if ([3, 10061, 10051].includes(id) && gameplay.jump.flying(ws)) { gameplay.jump.queueGround(ws,id,b); continue; }
        if ([3, 10061, 10051].includes(id) && (gameplay.effects.blocked(ws.entity) || gameplay.death.dead(ws))) {
          send(ws, 107, w => w.u32(r.id).i16(r.x).i16(r.y).u8(0));
          continue;
        }
        if (titles.handle(ws, id, b)) continue;
        if (ranking(ws, id, b)) continue;
        // A dead player may only read/panel/chat/revive: reject gameplay mutations centrally.
        if (gameplay.death.dead(ws) && deadPolicy.blocks(id)) { deadPolicy.reject(ws, id); continue; }
        if (gameplay.handle(ws, id, b)) continue;
        // Local world travel costs 1 tpoint. Quote and charge use the same fee.
        if (id === 2040) {
          if (!ws.ready) continue;
          const target = b.readInt32BE(0);
          if (!scenes.has(target)) continue;
          send(ws, 2060, w => w.i32(target).i32(1).u8(0));
          continue;
        }
        if (id === 2041) {
          const target = b.readInt32BE(0);
          const notice = text => send(ws, 112, w => w.u8(1).str(text));
          if (target === secretChamber.sceneId) {
            notice(`Hãy đến gặp NPC ${secretChamber.config.npc.name} ở Tương Dương (${secretChamber.config.npc.x}, ${secretChamber.config.npc.y}) để vào ${secretChamber.config.name}.`);
            continue;
          }
          if (!ws.ready || !ws.entity || target === r.scene || !scenes.has(target)) {
            notice("Không thể dịch chuyển tới bản đồ này.");
            continue;
          }
          if ((r.combat?.hp ?? 1) <= 0) {
            notice("Không thể dịch chuyển khi đã tử vong.");
            continue;
          }
          if (!Number.isFinite(r.wallet?.gold) || r.wallet.gold < 1) {
            notice("Không đủ tpoint để dịch chuyển (cần 1 tpoint).");
            continue;
          }
          if (!transferScene(ws, target)) {
            notice("Hiện không thể dịch chuyển tới bản đồ này.");
            continue;
          }
          r.wallet.gold -= 1;
          send(ws, 850, w => w.f64(r.wallet.gold).f64(r.wallet.locked || 0).f64(0));
          save();
          continue;
        }
        if (id === 2) {
          if (b.readInt32BE() !== r.scene || ws.ready) continue;
          ws.ready = true;
          gameplay.dummy(ws);
          ws.entity = { id: r.id, scene: r.scene, x: r.x, y: r.y, peer: ws, write: w => writeEntity(w,r) };
          world.add(ws.entity);
          syncMeirenEntity(ws);
          gameplay.effects.restore(ws.entity);
          gameplay.effects.snapshot(ws, ws.entity);
          gameplay.combo.reset(ws,true);
          gameplay.auto.configPacket(ws);
          gameplay.jump.state(ws);
          gameplay.resources(ws);
          gameplay.meridian.login(ws);
          gameplay.mounts.login(ws);
          gameplay.tasks.login(ws);
          gameplay.unlocks.login(ws);
          titles.ready(ws);
          gameplay.social.login(ws);
          gameplay.guild.login(ws);
          // Systems read out of the original client; each answers the panel's "request" op.
          for (const m of [gameplay.weapon, gameplay.dugu, gameplay.dck, gameplay.gl18, gameplay.dantian, gameplay.jingjie,
            gameplay.tuteng, gameplay.prestige, gameplay.mentor, gameplay.wedding,
            gameplay.arena, gameplay.huashan]) m.login(ws);
          gameplay.pvp.login(ws);
          gameplay.flying.login(ws);                     // Hiệu ứng bay (S 0xc9f); pushes only if the role owns any
          // Newer-build 29ee050459b0 ADD-SAFE panels; each pushes only if the role uses it (dormant for the mirror).
          for (const m of [gameplay.doiPhai, gameplay.honHoan, gameplay.lucLong, gameplay.thienPhu, gameplay.yuanpan, gameplay.vanBao]) m.login(ws);
          gameplay.inventory.qualities(ws);              // S1442: item quality colours (docs/ITEM-ASSETS.md)
          gameplay.welfare.login(ws);                    // Phúc lợi: count the login day, push the Hint dots
          send(ws,116,w=>{w.u32(r.id);appearance.write(w,r)});
          continue;
        }
        if (id === 4) {
          let channel = b[p++],
            text = str().slice(0, 300);
          for (const peer of clients) {
            if (peer.isBot || !peer.role) continue;
            // Channel 1 (Thế Giới) broadcasts to all online players; other channels stay in the same scene/copy.
            if (channel === 1 || (peer.role.scene === r.scene && (peer.entity?.place ?? peer.role.scene) === (ws.entity?.place ?? r.scene)))
              send(peer, 108, (w) =>
                w.u8(channel).u32(r.id).str(r.name).str(text),
              );
          }
          playerBots.onPlayerChat(ws, channel, text);
          continue;
        }
        if (id === 3) {
          if (!ws.ready) continue;
          const x = b.readInt16BE(0), y = b.readInt16BE(2), scene = scenes.get(r.scene);
          if (x < 0 || y < 0 || x >= scene.w || y >= scene.h) continue;
          if (!walkGuard.stop(ws, x, y)) continue;
          r.x = x; r.y = y;
          world.move(ws.entity, x, y);
          moveMeirenEntity(ws, x, y);
          for (const peer of world.observers(ws.entity))
            if (peer !== ws)
              send(peer, 106, (w) =>
                w
                  .u32(r.id)
                  .i16(r.x)
                  .i16(r.y)
                  .u8(b[4] || 0),
              );
          save();
        }
        if (id === 10061) {
          if (!ws.ready) continue;
          if (b.length < 5 || b[4] > 120 || b.length < 5 + Math.ceil(b[4] / 2))
            throw Error("walk length");
          let x = b.readInt16BE(0),
            y = b.readInt16BE(2),
            n = b[4],
            dx = [-1, 0, 1, 1, 1, 0, -1, -1],
            dy = [-1, -1, -1, 0, 1, 1, 1, 0];
          for (let i = 0; i < n; i++) {
            let d = (b[5 + (i >> 1)] >> (i % 2 ? 0 : 4)) & 15;
            if (d > 7) throw Error("direction");
            x += dx[d];
            y += dy[d];
          }
          if (!walkGuard.walk(ws, b)) continue;
          let s = scenes.get(r.scene);
          if (x >= 0 && y >= 0 && x < s.w && y < s.h) {
            r.x = x;
            r.y = y;
            world.move(ws.entity, x, y);
            moveMeirenEntity(ws, x, y);
            for (const peer of world.observers(ws.entity))
              if (peer !== ws)
                send(peer, 105, (w) => {
                  w.u32(r.id).u16(gameplay.movementSpeed(ws));
                  w.parts.push(b.subarray(0, 5 + Math.ceil(n / 2)));
                });
            save();
          }
        }
        if (id === 10051) {
          let x = b.readInt16BE(0),
            y = b.readInt16BE(2),
            s = scenes.get(r.scene),
            t = s.trans?.find(
              (t) => Math.abs(t.x - x) <= 1 && Math.abs(t.y - y) <= 1,
            );
          if (ws.ready && t && Math.max(Math.abs(r.x - t.x), Math.abs(r.y - t.y)) <= 1 && scenes.has(t.target)) {
            let dest = scenes.get(t.target),
              back = dest.trans?.find((t) => t.target === r.scene);
            removeMeirenEntity(ws);
            world.remove(ws.entity);
            ws.entity = null;
            r.scene = t.target;
            r.x = back?.x || Math.floor(dest.w / 2);
            r.y = back?.y || Math.floor(dest.h / 2);
            enter(ws);
            save();
          }
        }
      }
    } catch (e) {
      metrics.packetErrors++;
      console.error("packet", e.message);
      ws.close(1002, "Malformed packet");
    } finally { pending--; pendingBytes -= data.length; }
    }).catch(() => { ws.close(1011, "Command processing failed"); });
  });
});
async function bootstrap() {
  if (process.env.MYSQL_URL) {
    sqlStore = require("./database/mysql.cjs").MysqlStore.connect(process.env.MYSQL_URL);
    db = await sqlStore.load();
    checkpoint.write = snapshot => sqlStore.write(snapshot);
  }
  if (process.env.REDIS_URL) {
    sessions = await require("./cache/redis-sessions.cjs").RedisSessions.connect(process.env.REDIS_URL, config.sessionTtlMs);
    portalSessions = sessions.scope("mct:portal:", config.sessionTtlMs, 32);
    rememberTokens = sessions.scope("mct:remember:", 30 * 24 * 3600 * 1000, 64);
    tickets = sessions.scope("mct:ticket:", 120000, TICKET_LENGTH);
  }
  const { JsonAccounts, MysqlAccounts } = require("./auth/accounts.cjs");
  accounts = sqlStore ? new MysqlAccounts(sqlStore.pool) : new JsonAccounts(() => db, save);
  portal = require("./auth/portal.cjs").createPortal({
    accounts,
    sessions: portalSessions, remember: rememberTokens, tickets, server: sv, roles: () => db.roles,
  });
  server.listen(Number(process.env.PORT || 3100), "127.0.0.1", () => {
    const port = process.env.PORT || 3100;
    console.log("Client local: http://localhost:" + port + "/choi/");
    if (admin.enabled) console.log("Trang quản trị: http://localhost:" + port + "/admin/" + (admin.open ? " (không cần mã, chỉ từ máy này)" : ""));
  });
}
bootstrap().catch(async () => {
  console.error("Khởi động thất bại: kiểm tra kết nối lưu trữ và các migration");
  clearInterval(pingTimer);
  clearInterval(worldBossTimer); playerBots.stop();
  clearInterval(autoTimer); clearInterval(mobSpeechTimer); clearInterval(checkpoint.timer);
  await sqlStore?.close(); await sessions.close?.(); process.exitCode = 1;
});

function shutdown() {
  if (draining) return;
  draining = true;
  clearInterval(pingTimer);
  clearInterval(worldBossTimer);
  playerBots.stop();
  clearInterval(autoTimer);
  clearInterval(mobSpeechTimer);
  gameplay.effects.close();
  gameplay.jump.close();
  const deadline = setTimeout(() => { for (const ws of clients) ws.terminate(); server.closeAllConnections(); }, 5000);
  deadline.unref();
  for (const ws of clients) ws.close(1001, "Server shutdown");
  server.close(async () => {
    cdnMisses.close();
    try { save(); await checkpoint.close(); } catch { process.exitCode = 1; console.error("shutdown save failed"); }
    finally { await sqlStore?.close(); await sessions.close?.(); clearTimeout(deadline); }
  });
  wss.close();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
