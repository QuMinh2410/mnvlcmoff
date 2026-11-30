# Mộng Chí Tôn — local runtime

A self-hosted server for the Mộng Chí Tôn H5 client (build `7c1bebf98598`). It has three parts:

| Directory | Contents |
|---|---|
| `server/` | Node.js backend: HTTP API, static/CDN serving, binary WebSocket protocol, gameplay |
| `client/` | Mirrored original web client, served as-is (do not edit) |
| `resolved-data/` | World data the server needs: scenes, terrain, monsters, spawn spots, tasks, mall, mounts |

For architecture and internals, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Vietnamese) and [`server/README.md`](server/README.md) (Vietnamese).

## Requirements

- **Node.js 20 or newer.** `redis`, `playwright` and `@redis/*` declare `engines: >=20`. Ubuntu 22.04's own `nodejs` package (v12) is too old. This host runs Node 24 LTS from the NodeSource apt repository:

  ```bash
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" \
    | sudo tee /etc/apt/sources.list.d/nodesource.list
  sudo apt-get update && sudo apt-get install -y nodejs
  ```

- **MySQL 8, Redis 6, nginx** (Ubuntu packages). None is strictly required: without MySQL and Redis the server falls back to a JSON state file and in-memory sessions. This host runs the full stack, provisioned by `deploy/setup-stack.sh` (see below).

## Install and run locally

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci   # Playwright is only used by data-capture tooling
npm start                                   # http://127.0.0.1:3100/choi/
```

Logging in only needs an account name; there are no real account passwords.

Game state is stored in `server/storage/state.json`. To run a separate instance that doesn't touch it:

```bash
PORT=32180 STATE_FILE=/tmp/mct-staging.json node server/index.cjs
```

Environment variables are listed in `.env.example`. Nothing loads them automatically, so export them yourself or put them in `/etc/mongchiton.env` for the service.

## Production stack on this host

```
Internet ──:80──▶ nginx ──▶ 127.0.0.1:3100 game server (systemd: mongchiton)
                                   ├──▶ 127.0.0.1:3306 MySQL  (characters, authoritative)
                                   └──▶ 127.0.0.1:6379 Redis  (login sessions, db 1)
```

- **Public URL:** `http://103.15.222.86/choi/` (portal at `/`). Only ports 22 (SSH) and 80 (nginx) are reachable from outside. MySQL, Redis and the game server bind to loopback only.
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
npm test                               # 112 unit/integration tests (node:test)
node --test server/tests/jump.test.cjs # a single test file
```

The MySQL and Redis integration tests (`server/tests/*.integration.cjs`) are not part of `npm test`. Run them only against throwaway databases, never the `mongchiton` DB or Redis db 1:

```bash
MYSQL_TEST_URL=mysql://USER:PASS@127.0.0.1:3306/scratch_db REDIS_TEST_URL=redis://:PASS@127.0.0.1:6379/15 \
  node --test server/tests/mysql.integration.cjs server/tests/redis.integration.cjs
```

## MySQL (manual setup elsewhere)

`setup-stack.sh` already does these steps on this host. Setting `MYSQL_URL` makes MySQL the authoritative store, so run the migrations and import the JSON state first:

```bash
MYSQL_URL=mysql://USER:PASS@127.0.0.1:3306/mct npm run db:migrate
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json npm run db:import            # dry run
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json node server/scripts/import-state.cjs --apply
```

Stop the game server and back up the state file before you import.

## Security notes

- **Login has no password.** Anyone who can reach the public URL can log in as *any* account name, including the names of existing accounts, and play those characters. This is how the local runtime was designed. Before sharing the URL widely, add real authentication or put the site behind an allowlist or HTTP basic auth in nginx.
- **Traffic is unencrypted.** The site is plain HTTP and has no TLS, because a certificate needs a domain name.
- **No host firewall.** ufw is inactive. Exposure is limited because every service except SSH and nginx binds to loopback.
- **This GitHub repository is public.** `server/config/resources.json` (the client resource key) and `server/storage/` (character state and backups) are committed and therefore public.

## Changelog

**2026-11-30: MySQL, Redis, nginx and public access**
- Installed MySQL 8.0.46, Redis 6.0.16 and nginx 1.18 (Ubuntu packages), all enabled at boot.
- Added `deploy/setup-stack.sh` together with the MySQL, Redis and nginx configs, the env template and a schema reference dump (`deploy/mysql/schema.sql`).
- Migrated character storage from `server/storage/state.json` to MySQL. All 4 roles were imported and verified field-for-field, `next_role_id` is 100005, and the backup is `server/storage/backups/before-mysql-import-1796012584.json`. Sessions now live in Redis.
- The game is publicly reachable at `http://103.15.222.86/` through nginx.
- `mongchiton.service` now starts after MySQL and Redis.
- Verified: `npm test` passes 112/112; the MySQL and Redis integration tests pass against a throwaway DB; an end-to-end run over the public IP (HTTP login, role create, WebSocket hello, scene enter with 119 entities) wrote to MySQL and Redis as expected. The smoke-test role and session were removed afterwards. Re-running `setup-stack.sh` does not re-import data.

**2026-11-30: runtime environment set up**
- Installed Node.js 24 LTS (NodeSource apt repository) and the locked npm dependencies (`npm ci`, without Playwright browsers).
- Added `deploy/mongchiton.service` and `deploy/install-service.sh`. The `mongchiton` service, which this README already referenced but which didn't exist, is now installed, enabled and running on port 3100.
- Added `node_modules/` to the repository `.gitignore`.
- Added `docs/ARCHITECTURE.md`, a full architecture and operations write-up.
- Verified: `npm test` passes 112/112; `/healthz` returns 200; `/choi/`, CSS/JS bundles and scene data are served, with original domains rewritten; `/api/login` works.
- Not set up: MySQL, Redis and nginx (all optional). The service runs on JSON state and in-memory sessions.
