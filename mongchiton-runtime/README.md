# Mộng Chí Tôn — local runtime

A self-hosted server for the Mộng Chí Tôn H5 client (build `7c1bebf98598`). It has three parts:

| Directory | Contents |
|---|---|
| `server/` | Node.js backend: HTTP API, static/CDN serving, binary WebSocket protocol, gameplay |
| `client/` | Mirrored original web client, served as-is (do not edit) |
| `resolved-data/` | World data the server needs: scenes, terrain, monsters, spawn spots, tasks, mall, mounts |

For architecture and internals, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Vietnamese) and [`server/README.md`](server/README.md) (Vietnamese).

## Requirements

- **Linux, macOS or Windows.** `deploy/setup-stack.sh` targets Ubuntu 22.04. For a local run on any of them, the repository root has `run.sh` and `run.bat`, which go from zero to a running server (see the root `README.md`). On Windows, one test (`multiplayer.test.cjs`) is skipped because it needs POSIX `SIGTERM`.
- **Node.js 20 or newer.** `redis`, `playwright` and `@redis/*` declare `engines: >=20`. Ubuntu 22.04's own `nodejs` package (v12) is too old. One way to get Node 24 LTS is the NodeSource apt repository:

  ```bash
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" \
    | sudo tee /etc/apt/sources.list.d/nodesource.list
  sudo apt-get update && sudo apt-get install -y nodejs
  ```

- **MySQL 8, Redis 6, nginx** (Ubuntu packages). None is strictly required: without MySQL and Redis the server falls back to a JSON state file and in-memory sessions. For production, `deploy/setup-stack.sh` provisions all three (see below).

## Install and run locally

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci   # Playwright browsers are not needed (see note below)
npm start                                   # http://127.0.0.1:3100/choi/
```

`playwright` and `acorn` are still listed in `package.json`, but nothing in this tree requires them. They belonged to the data-capture scripts (`capture-*.cjs`, `smoke-*.cjs`), which are not in the repository.

Players register at `/dang-ky/` and log in with a password through the portal at `/` (see [Accounts and login](#accounts-and-login)). For local experiments, `OPEN_LOGIN=1` restores the old name-only login in the game's dev lobby.

Without `MYSQL_URL`, game state is stored in `server/storage/state.json`. To run a separate instance that doesn't touch it:

```bash
PORT=32180 STATE_FILE=/tmp/mct-staging.json node server/index.cjs
```

Environment variables are listed in `.env.example`. Nothing loads them automatically, so export them yourself or put them in `/etc/mongchiton.env` for the service.

## Production stack

```
Internet ──:80──▶ nginx ──▶ 127.0.0.1:3100 game server (systemd: mongchiton)
                                   ├──▶ 127.0.0.1:3306 MySQL  (characters, authoritative)
                                   └──▶ 127.0.0.1:6379 Redis  (login sessions, db 1)
```

- **Public entry:** nginx on port 80 serves the login portal at `/`, registration at `/dang-ky/` and the game at `/choi/`. MySQL, Redis and the game server bind to loopback only, so only SSH (22) and nginx (80) need to be reachable from outside.
- **`/healthz`** is restricted to localhost by nginx. Check it with `curl http://127.0.0.1/healthz`.
- **Characters live in MySQL** (`mongchiton.characters`, one JSON document per role). `server/storage/state.json` is no longer written. It is kept only as the pre-migration snapshot, and editing it has no effect. Back up with `MYSQL_URL=... BACKUP_STATE_FILE=/path/new.json node server/scripts/backup-state.cjs`.
- **Secrets are not in git.** The generated MySQL and Redis passwords live in `/etc/mongchiton.env` (0600, read by the service) and `/etc/redis/mongchiton-secret.conf` (`requirepass`). `deploy/mongchiton.env.example` is the template.

### Provisioning (`deploy/`)

| File | Installed to | Purpose |
|---|---|---|
| `setup-stack.sh` | — | Idempotent provisioning: installs packages, generates secrets once, applies configs, creates the DB and user, runs migrations, imports the JSON state once (only while the DB is empty, with a backup in `server/storage/backups/`), installs the service and nginx site, and refreshes `mysql/schema.sql` |
| `mongchiton.service` | `/etc/systemd/system/` | Game server unit (sandboxed; starts after MySQL and Redis) |
| `mongchiton.env.example` | `/etc/mongchiton.env` | Environment template (`PORT`, `MYSQL_URL`, `REDIS_URL`, ...) |
| `mysql/mongchiton.cnf` | `/etc/mysql/mysql.conf.d/zz-mongchiton.cnf` | Loopback bind, X Protocol off, utf8mb4, sizing |
| `mysql/create-database.sql` | — | Database `mongchiton` and least-privilege user `mongchiton@localhost` (password substituted at run time) |
| `mysql/schema.sql` | — | Reference dump of the live schema. The source of truth is `server/migrations/*.sql` |
| `redis/mongchiton.conf` | `/etc/redis/mongchiton.conf` (included from `redis.conf`) | Loopback bind, 128 MB cap with `volatile-ttl` eviction, password via an include |
| `nginx/mongchiton.conf` | `/etc/nginx/sites-available/mongchiton` (default site) | Reverse proxy for HTTP and the `/ws` WebSocket, 64 KiB body limit, gzip, `/healthz` restricted to localhost |

```bash
sudo deploy/setup-stack.sh   # safe to re-run after changing any file in deploy/
```

New schema changes go in a new `server/migrations/NNN_*.sql` file. Then run `set -a; . /etc/mongchiton.env; set +a; npm run db:migrate`, or simply re-run `setup-stack.sh`.

## Accounts and login

The shipped client already contains the publisher's full portal flow. It only needed a server that answers it, which `server/src/auth/` now provides:

```
/dang-ky/ ──POST /lapi/register──▶ accounts (MySQL `accounts`, scrypt hashes)
/  (portal) ─POST /lapi/login {account,password}──▶ portal session (32 hex)
            ─GET /lapi/servers ─POST /lapi/ticket──▶ single-use ticket v1.… (2 min)
/choi/#t=… ─POST /lapi/resolve─POST /api/login {ticket}──▶ game token (48 hex) ─▶ WebSocket
```

- **Endpoints:** `/lapi/register`, `/lapi/login` (password, or a remembered 64-hex token valid for 30 days), `/lapi/forget`, `/lapi/servers`, `/lapi/ticket`, `/lapi/resolve`, `/lapi/wallet` (disabled), `/lapi/logout`. Field names and token formats follow the obfuscated client (`chunk-NP2TEURA` / `chunk-7L5GGQ6D`); the comments in `server/src/auth/portal.cjs` cite them.
- **`/api/login` takes a ticket only.** Name-only login is refused unless `OPEN_LOGIN=1`, which the spawning tests use.
- **Account names** are 4–32 characters `[a-z0-9_]`, normalized to lowercase. Passwords are 8–128 characters and may not contain the account name.
- **Names that already own characters cannot be registered**, for example accounts whose characters were created before registration existed. Give such an account a password with `set-password.cjs` (or from the admin panel):

  ```bash
  set -a; . /etc/mongchiton.env; set +a
  read -rs PW && printf %s "$PW" | node server/scripts/set-password.cjs <account>   # --allow-weak skips the 8-char rule
  ```

- **Rate limits** (in memory, per process): 10 failed logins per account+IP and 60 per IP per 15 minutes, then HTTP 429 with `Retry-After`. Registration is limited to 5 per IP per hour. The client IP comes from nginx's `X-Real-IP`, trusted only when the request arrives from loopback.
- **Where tokens live:** portal sessions, remembered logins and tickets are stored in Redis under `mct:portal:`, `mct:remember:` and `mct:ticket:` (keys are SHA-256 of the token), or in memory when Redis is not configured.
- **Absolute URLs:** the client only follows absolute portal and game URLs, so `vlcm.client.json` (`portal`) and the portal's server entries (`page`, `http`) are built from the request's `Host` and `X-Forwarded-Proto` headers.
- **Register button:** the portal's built-in "Đăng ký" button pointed at the publisher's site. The server swaps that literal in the obfuscated string table (`server/src/auth/client-strings.cjs`) for `/dang-ky/` while serving the JS. The files under `client/` are unchanged.

## Scripts

All scripts live in `server/scripts/`. `migrate`, `import-state` and `backup-state` require `MYSQL_URL`. `set-password` and `make-vip` use MySQL when `MYSQL_URL` is set and the JSON state file (`STATE_FILE`) otherwise. Export `/etc/mongchiton.env` first on the production host.

| Script | Purpose |
|---|---|
| `migrate.cjs` (`npm run db:migrate`) | Applies `server/migrations/*.sql` in order, tracked in `schema_migrations` |
| `import-state.cjs` (`npm run db:import`) | Copies a JSON state file into MySQL (dry run unless `--apply`) |
| `backup-state.cjs` | Dumps characters to a JSON file (`BACKUP_STATE_FILE`) |
| `set-password.cjs <account>` | Sets an account password, read from stdin (`--allow-weak` skips the rules) |
| `make-vip.cjs <account-or-name>` | Gives one character the admin VIP package (see below) |
| `client-data.cjs [table.json]` | Decrypts the client's `.vres` data tables into `resolved-data/client-data/` |

## Admin panel

`/admin/` is a character editor for operators (`server/src/admin/`, page `server/public/admin.html`). For any character it can:

- set the name, level (potential points are recomputed: 10 at level 1, +5 per level), EXP, unspent points, copper, TPoint, locked TPoint, zhenqi and bag pages; give back all spent points;
- add items to the bag or wear gear directly (the worn piece moves to the bag), remove items or part of a stack; wear the whole 14-slot Chí Tôn character set at once, or strip every worn piece into the bag. The picker lists the server's entire item catalog, filtered by character gear, mount gear, upgrade materials or everything else;
- fill the bag with every upgrade material the server actually consumes, for players who want to do the upgrading by hand. The list is derived from the live configs (`meridian.json`, `mount-rules.json` and the ids `inventory.cjs`, `guild.cjs` and `jump-appearance.cjs` read), so it cannot drift from what gameplay accepts;
- learn skills at a chosen level, either all at once or one group at a time. The groups are the skill window's own: phái (tab 1, 门派绝学), Giang Hồ (tab 2, 江湖绝学) and khác (tabs 3, 4, 9, 13, 14, 其他绝学). Phu thê (tab 5) is a fourth group kept apart, because those skills need a spouse the local server has no data for and so stay uncastable; "learn everything" covers the first three. Single skills can also be set or forgotten;
- add mounts (optionally fully grown) or remove them (their gear returns to the bag); grow one mount or the whole stable to the ceiling of the local growth rules; resize the stable up to 10 slots; fit or remove mount gear piece by piece, or the whole 4-slot Chí Tôn mount set, without going through the in-game mount window;
- open all meridians (both tiers, all eight Khí Hải, Long Châu and Hộ Thể) or clear them; set the Dịch Cân Kinh training stance, which is the only training field gameplay reads (skill 90001 Dịch Cân Hoạt Huyết: stance 6 → 1 s immunity, stance 12 → 8 s). Only the stances with observed durations are accepted;
- manage titles: hand any title to the character or take it back, hide or show each owned title above the head, and turn the whole head display off. "Võ Lâm Chí Tôn" uses `role.vipTitle`, the flag `make-vip.cjs` already sets; the two Top 10 titles are recomputed from the live roster every two seconds, so a hand-out writes `role.titlesGranted`, which `titles.cjs` treats as holding the title outright;
- spend the four potential points directly (they are named for what `stats()` spends them on, since the original attribute names are not in the captured data) and set the head avatar (10–39, the range packet 1200 accepts) and sex;
- hand out quests, mark their server-counted objectives done, mark them completed (without paying rewards) or clear them. Objectives counted from the bag or the stable stay derived, because `tasks.cjs` recomputes those;
- found a guild for the character (no level, copper or Bang Chủ Lệnh needed), put it into an existing one, set its rank, in-guild title and bang cống, set the guild's treasury, notice and auto-join, make it leave, or disband the guild. A guild lives on its founder's role, so every edit goes through whichever role owns it;
- pick which mount is ridden and which fights, unlock every illusion skin and choose the ride/fight skin;
- switch item buffs on and off with the original durations from `resolved-data/original-mall.json`, extend or drop the two Ấn Lăng Ba seals, and reset the day's Kỳ Trân Các purchase limits;
- grant the VIP package (same as `make-vip.cjs`);
- teleport the character, kick it from the game, set the account's password, lock or unlock the account, create another character on it, or delete this character for good (the exact name must be retyped; deleting a founding guild leader disbands the guild).

**Locked accounts.** Locking writes `locked_at` (MySQL, migration `003_account_lock.sql`) or `lockedAt` (JSON state) and `portal.cjs` then refuses password logins, remembered-token logins and any request on an already-open session, deleting that session. A character online at the moment of locking is dropped so it cannot come back. An account with no password row cannot log in anyway, so locking one is refused.

Binh khí and Chiến hồn have no admin actions, because the server runs neither system, so any edit would be invisible in game. The panel says so rather than offering a dead button. What each still needs differs: Binh khí (Ám khí, bow and arrows, Ống Tiêu) already has its captured original data in `resolved-data/client-data/weapon.json` — 28 Ám khí grades, 8 bow grades, 18 arrows, 28 Ống Tiêu grades with their skills and materials — and only needs a server module (role state plus packet handlers). Chiến hồn has a client module (`m-chien-hon-*.js`) and its own art, but no captured table in `resolved-data/`, so its data has to be observed from the original server first.

Edits run inside the game server on the live character, are saved immediately, and are written to the log as `[admin] <ip> <action> role=<id> ...`. If the player is online, level, money, items, character gear, potential points, buffs, titles and mall limits appear in the game right away; renames, skills, mounts, mount gear, meridians, training, appearance, quests, guild, seals, account locks and the VIP package disconnect the player (close code 4000) so the client reloads everything on the next login.

**Access.** The panel is off unless `ADMIN_TOKEN` (16 characters or more) or `ADMIN_LOCAL=1` is set. It only answers loopback clients, because the site is plain HTTP and the token would otherwise cross the network in clear text; nginx denies `/admin` and `/admin-api` from outside as well. Every API request must carry the `X-VLCM-Admin: 1` header, which a page on another site cannot add (CSRF). Ten wrong tokens from one IP block it for 15 minutes.

- **Local (`run.sh` / `run.bat`):** these set `ADMIN_LOCAL=1`, so `http://localhost:3100/admin/` opens without a token. In this mode the request's `Host` must also be `localhost`, `127.0.0.1` or `[::1]`, which stops DNS-rebinding pages. `ADMIN_LOCAL` is ignored when `ADMIN_REMOTE=1` is set; never set it on a shared server.
- **Production:** `setup-stack.sh` appends a generated `ADMIN_TOKEN` to `/etc/mongchiton.env` (restart the service after the first run). Read it with `sudo grep ADMIN_TOKEN /etc/mongchiton.env`, open an SSH tunnel and browse locally:

  ```bash
  ssh -L 3100:127.0.0.1:3100 <user>@<server>   # then open http://localhost:3100/admin/
  ```

`ADMIN_REMOTE=1` lifts the loopback rule. Use it only behind HTTPS.

## VIP characters (admin)

`server/scripts/make-vip.cjs <account-or-name>` gives one character the admin VIP package: level 200, every skill of its sect at level 200, both meridian tiers and all Khí Hải complete, the local VIP gear set (`server/data/vip-gear.json`, 14 worn slots plus 4 mount-gear slots), five top mounts at grade 100 with VIP mount gear, the exclusive title "Võ Lâm Chí Tôn" (`titles.cjs` id 3, flag `role.vipTitle`), currency and consumables. VIP stats are local balance, not original data. With the server running, use the admin panel's "Gói VIP" button instead. The script edits storage directly, and the server rewrites every character on each checkpoint, so stop it first:

```bash
systemctl stop mongchiton && (set -a; . /etc/mongchiton.env; node server/scripts/make-vip.cjs <account>); systemctl start mongchiton
```

## Client data files

The client loads about 25 data tables (`data/*.json`) as encrypted `.vres` files from the CDN. `server/scripts/client-data.cjs` decrypts them into `resolved-data/client-data/`, using the key in `server/config/resources.json` and the client's own `resenc` scheme (ChaCha with SHA-256-derived file names; details in the script header). Files missing from the mirror are fetched from the upstream CDN and cached.

```bash
node server/scripts/client-data.cjs              # all known tables
node server/scripts/client-data.cjs kungfu.json  # one table
```

The tables hold client-side data only: system tables (kungfu, hidden weapons, bows, amulets, wedding, collections), shop lists with item descriptions, skill and mount tooltips, the tutorial guide, and UI strings. They contain **no quest definitions and no full item catalog**; in the original game the server sends both over the socket. `world.json`, `mobs.json`, `audio.json` and `target.json` are identical to the copies already in `resolved-data/`.

## Run as a service (systemd)

The unit file and an installer live in `deploy/`:

```bash
sudo deploy/install-service.sh --start    # copy the unit, daemon-reload, enable, (re)start
sudo systemctl status mongchiton
sudo systemctl restart mongchiton
journalctl -u mongchiton -f
```

`deploy/mongchiton.service`:
- Runs `node server/index.cjs` from `/root/vlcm/mongchiton-runtime` on port 3100. It reads optional overrides from `/etc/mongchiton.env`.
- Allows 30 s to stop (`TimeoutStopSec=30`). On SIGTERM the server drains connections for up to 5 s, then writes its final save.
- Restarts on failure.
- Runs as root, because the checkout sits under `/root` (mode 0700). It is sandboxed (`ProtectSystem=strict`, `ProtectHome=read-only`, `NoNewPrivileges`, ...). The only writable paths are `server/storage/` (state) and `client/cdn-mct.tepaylink.vn/h5/` (the server caches CDN assets that are missing locally there).
- If you move the checkout, for example to `/opt/mongchiton` with a dedicated user, update `WorkingDirectory` and `ReadWritePaths` in the unit.

If nginx is used, proxy both HTTP and the WebSocket path `/ws` to `127.0.0.1:3100`.

## Checks

```bash
curl http://127.0.0.1:3100/healthz     # 200 when healthy; 503 while draining or after a failed save
npm test                               # 133 tests in 41 files (node:test); spawning tests set OPEN_LOGIN=1 themselves
node --test server/tests/jump.test.cjs # a single test file
```

The MySQL and Redis integration tests (`server/tests/*.integration.cjs`) are not part of `npm test`. Run them only against throwaway databases, never the `mongchiton` DB or Redis db 1:

```bash
MYSQL_TEST_URL=mysql://USER:PASS@127.0.0.1:3306/scratch_db REDIS_TEST_URL=redis://:PASS@127.0.0.1:6379/15 \
  node --test server/tests/mysql.integration.cjs server/tests/redis.integration.cjs
```

## MySQL (manual setup elsewhere)

`setup-stack.sh` already does these steps. Setting `MYSQL_URL` makes MySQL the authoritative store, so run the migrations and import the JSON state first:

```bash
MYSQL_URL=mysql://USER:PASS@127.0.0.1:3306/mct npm run db:migrate
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json npm run db:import            # dry run
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json node server/scripts/import-state.cjs --apply
```

Stop the game server and back up the state file before you import.

## Security notes

- **Login requires a password** (since 2026-11-30). Before that, anyone could log in as any account name. The registration form has no CAPTCHA or email verification, so per-IP rate limits are the only defence against bulk sign-ups.
- **Traffic is unencrypted.** The site is plain HTTP and has no TLS, because a certificate needs a domain name. Passwords therefore cross the network in clear text until HTTPS is set up.
- **Firewall.** `setup-stack.sh` does not configure one. Every service except SSH and nginx binds to loopback; a host firewall that allows only ports 22 and 80 adds defence in depth.
- **Admin panel** is reachable from localhost only (app check plus nginx rule). The token is a bearer secret: keep it in `/etc/mongchiton.env`, don't set `ADMIN_REMOTE=1` without HTTPS, and keep `ADMIN_LOCAL=1` to developer machines.
- **This GitHub repository is public.** `server/config/resources.json` (the client resource key) and `server/storage/` (character state and backups) are committed and therefore public.

## Changelog

**2026-12-02: admin without a token for local runs; host details removed from the docs**
- `ADMIN_LOCAL=1` opens the admin panel without a token, still for loopback clients only, and only when the `Host` is `localhost`/`127.0.0.1`/`[::1]`. It is ignored together with `ADMIN_REMOTE=1`. `run.sh`/`run.bat` set it instead of generating `.local/admin-token`.
- Every admin API request now needs the `X-VLCM-Admin: 1` header (CSRF guard).
- Removed the production server's address, account names, installed versions and other host-specific details from the documentation and examples.
- Verified: `npm test` 133 tests, 132 passed and 1 skipped on Windows (new test for `ADMIN_LOCAL`: no token needed, header/Host/remote checks still refuse).

**2026-12-02: admin panel**
- Added `/admin/` with its API `/admin-api/*` (`server/src/admin/`, `server/public/admin.html`): edit level, EXP, points, money, bag pages, name; add/remove items and wear gear; skills; mounts; meridians; VIP package and title; teleport; kick; account password.
- Access: `ADMIN_TOKEN` (off when unset), loopback clients only (`ADMIN_REMOTE=1` to override), 10 failures per IP per 15 minutes. nginx denies `/admin*` from outside; `setup-stack.sh` generates the token.
- `make-vip.cjs` now uses the shared `server/src/admin/vip.cjs`, and no longer runs when required as a module.
- Verified: `npm test` 132 tests, 131 passed and 1 skipped on Windows (8 new admin tests, including an online player receiving a live level update and being re-logged after a skill change). The page was checked in Chrome: login, character list, info, items and mounts tabs, adding an item.

**2026-12-02: documentation refresh**
- Rewrote the repository root `README.md` (it held only a title).
- Added `run.sh` (Linux/macOS) and `run.bat` + `run.ps1` (Windows) at the repository root: they find or download a portable Node.js, run `npm ci`, and start the server on `.local/state.json`.
- Windows support: `persistence/checkpoint.cjs` no longer fsyncs the state directory on Windows (that fails with `EPERM` there) and retries the rename briefly when antivirus or OneDrive holds the file. `multiplayer.test.cjs` is skipped on Windows because it needs POSIX `SIGTERM`.
- Updated this README: test count (124), a scripts table, supported platforms, and the unused `playwright`/`acorn` dependencies.
- Fixed stale lines in `CLAUDE.md`, `server/README.md`, `docs/ARCHITECTURE.md` and `.env.example` (name-only login, missing scripts, files described as "not in git").
- Verified: Windows 11 (Node 22 and a downloaded Node 24) passes 123 tests with 1 skipped. Before the fix, 6 tests failed there. Ubuntu 24.04 with no Node.js installed (`run.sh` downloaded Node 24) passes 124/124. On both, register → portal login → ticket → game login → character creation worked and was saved.

**2026-11-30: account registration and password login**
- Added the registration page `/dang-ky/` (`server/public/dang-ky.html`), which matches the portal's style and works on mobile.
- Added the portal API `/lapi/*` and the `accounts` table (`server/migrations/002_accounts.sql`, applied). Passwords are hashed with scrypt.
- Closed name-only login: `/api/login` now takes a single-use ticket. `OPEN_LOGIN=1` is for tests and dev only.
- `vlcm.client.json` now sets `api: "/lapi"` and an absolute `portal`, which switches the shipped client from its "dev login" screen to the real portal flow.
- Added `server/scripts/set-password.cjs` for legacy accounts. Added `X-Forwarded-Proto` to the nginx config.
- Verified: `npm test` passes 119/119 (7 new auth tests). A headless Chromium run through nginx went through register → portal login → server list → ticket → game channel select → character-creation screen.

**2026-11-30: MySQL, Redis and nginx**
- Added `deploy/setup-stack.sh` together with the MySQL, Redis and nginx configs, the env template and a schema reference dump (`deploy/mysql/schema.sql`).
- Character storage moved from `server/storage/state.json` to MySQL: `setup-stack.sh` imports the JSON state once, while the database is empty, after a backup in `server/storage/backups/`. Sessions moved to Redis.
- nginx serves the game on port 80.
- `mongchiton.service` now starts after MySQL and Redis.
- Verified: `npm test` passes 112/112; the MySQL and Redis integration tests pass against a throwaway DB; an end-to-end run through nginx (HTTP login, role create, WebSocket hello, scene enter) wrote to MySQL and Redis as expected. Re-running `setup-stack.sh` does not re-import data.

**2026-11-30: runtime environment set up**
- Added `deploy/mongchiton.service` and `deploy/install-service.sh`. The `mongchiton` service, which this README already referenced but which didn't exist, runs the server on port 3100.
- Added `node_modules/` to the repository `.gitignore`.
- Added `docs/ARCHITECTURE.md`, a full architecture and operations write-up.
- Verified: `npm test` passes 112/112; `/healthz` returns 200; `/choi/`, CSS/JS bundles and scene data are served, with original domains rewritten; `/api/login` works.
