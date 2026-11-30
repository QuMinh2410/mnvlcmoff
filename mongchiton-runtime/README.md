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

- **Optional:** MySQL (character storage) and Redis (session storage). Without them the server stores state in a JSON file and keeps sessions in memory, which is the current setup on this host.
- **Optional:** nginx in front, if the game must be reachable from outside. The server only binds `127.0.0.1`.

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

The MySQL and Redis integration tests (`server/tests/*.integration.cjs`) are not part of `npm test`. Run them only against throwaway databases, for example `MYSQL_TEST_URL=... node --test server/tests/mysql.integration.cjs`.

## MySQL (optional)

Setting `MYSQL_URL` makes MySQL the authoritative store. Run the migrations and import the JSON state first:

```bash
MYSQL_URL=mysql://USER:PASS@127.0.0.1:3306/mct npm run db:migrate
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json npm run db:import            # dry run
MYSQL_URL=... IMPORT_STATE_FILE=server/storage/state.json node server/scripts/import-state.cjs --apply
```

Stop the game server and back up the state file before you import.

## Changelog

**2026-11-30: runtime environment set up**
- Installed Node.js 24 LTS (NodeSource apt repository) and the locked npm dependencies (`npm ci`, without Playwright browsers).
- Added `deploy/mongchiton.service` and `deploy/install-service.sh`. The `mongchiton` service, which this README already referenced but which didn't exist, is now installed, enabled and running on port 3100.
- Added `node_modules/` to the repository `.gitignore`.
- Added `docs/ARCHITECTURE.md`, a full architecture and operations write-up.
- Verified: `npm test` passes 112/112; `/healthz` returns 200; `/choi/`, CSS/JS bundles and scene data are served, with original domains rewritten; `/api/login` works.
- Not set up: MySQL, Redis and nginx (all optional). The service runs on JSON state and in-memory sessions.
