# vlcm

A self-hosted server for the **Mộng Chí Tôn** H5 MMO client. The original web client is mirrored unchanged, and a Node.js backend reimplements what the game needs from a server: the login portal, the HTTP API, static/CDN serving and the binary WebSocket protocol with gameplay.

Everything lives in [`mongchiton-runtime/`](mongchiton-runtime/):

| Path | Contents |
|---|---|
| [`server/`](mongchiton-runtime/server/) | Node.js backend (CommonJS, no build step): HTTP + WebSocket, gameplay, auth, persistence, tests |
| [`client/`](mongchiton-runtime/client/) | Mirrored original web client and CDN assets, served as-is (do not edit) |
| [`resolved-data/`](mongchiton-runtime/resolved-data/) | World data captured from the original game: scenes, terrain, monsters, spawn spots, tasks, mall, mounts |
| [`deploy/`](mongchiton-runtime/deploy/) | Production provisioning: systemd unit, MySQL / Redis / nginx configs, `setup-stack.sh` |
| [`docs/ARCHITECTURE.md`](mongchiton-runtime/docs/ARCHITECTURE.md) | Architecture and operations write-up (Vietnamese) |

## Quick start (zero to local run)

One script takes a fresh machine to a running game. Nothing needs to be installed first: if Node.js 20+ is missing, the script downloads a portable copy.

| OS | Command |
|---|---|
| Windows | Double-click `run.bat`, or run `run.bat` in a terminal |
| Linux / macOS | `./run.sh` |

The script then:

1. Uses the installed Node.js if it is version 20 or newer. Otherwise it downloads the latest Node.js 24.x from nodejs.org into `.runtime/`, checks its SHA-256 and uses it. This needs no admin rights and changes nothing system-wide.
2. Runs `npm ci` the first time, and again only when `package-lock.json` changes.
3. Starts the server at `http://localhost:3100/` with its own data file `.local/state.json`. MySQL and Redis are not used, and the committed `server/storage/state.json` is not touched.
4. Opens the browser once the server is up. Register at `/dang-ky/`, then log in at `/`. Stop with Ctrl+C.
5. Enables the admin panel at `http://localhost:3100/admin/` (edit level, money, items, gear, skills, mounts, meridians of any character). The token is generated once into `.local/admin-token` and printed at startup. See [Admin panel](mongchiton-runtime/README.md#admin-panel).

Options (Windows name / Linux name):

| Windows | Linux / macOS | Effect |
|---|---|---|
| `-Port 3200` | `--port 3200` | Use another port |
| `-OpenLogin` | `--open-login` | Skip accounts: name-only dev login at `/choi/` |
| `-NoBrowser` | `--no-browser` | Don't open a browser |
| `-Reset` | `--reset` | Delete the local game data first |
| `-Test` | `--test` | Run the test suite instead of the server |
| `-PortableNode` | `--portable-node` | Use the downloaded Node.js even if one is installed |

The first run needs internet access (Node.js, npm packages, and game assets missing from the local mirror, which the server fetches from the upstream CDN). `.runtime/` and `.local/` are git-ignored. Delete them to start over.

### Manual start

```bash
cd mongchiton-runtime
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci
OPEN_LOGIN=1 npm start        # http://127.0.0.1:3100/choi/  (name-only dev login)
npm test                      # 132 tests (node:test)
```

Without `OPEN_LOGIN=1`, players register at `/dang-ky/` and log in with a password through the portal at `/`. MySQL and Redis are optional: without them the server stores characters in a JSON file and keeps sessions in memory.

## Documentation

- [`mongchiton-runtime/README.md`](mongchiton-runtime/README.md): setup, production stack, accounts and login, admin panel and scripts, security notes, changelog.
- [`mongchiton-runtime/docs/ARCHITECTURE.md`](mongchiton-runtime/docs/ARCHITECTURE.md): HTTP layer, wire protocol, packet IDs, gameplay core, persistence (Vietnamese).
- [`mongchiton-runtime/server/README.md`](mongchiton-runtime/server/README.md): server layout and monster-data rules (Vietnamese).
- [`mongchiton-runtime/CLAUDE.md`](mongchiton-runtime/CLAUDE.md): conventions for working on the code.

## Notes

- **This repository is public.** It includes the client resource key (`server/config/resources.json`) and character snapshots (`server/storage/`). Production secrets (MySQL/Redis passwords) live only in `/etc/mongchiton.env` on the host.
- `node_modules/`, `.runtime/`, `.local/`, `mongchiton-runtime.zip` and SQL dumps in `server/storage/backups/` are git-ignored.
- Tested 2026-12-02 from a clean start: Windows 11 (`run.bat`: 123 passed, 1 skipped) and Ubuntu 24.04 with no Node.js installed (`run.sh`: 124/124). On both, register → portal login → ticket → game login → character creation worked and was saved to `.local/state.json`.
