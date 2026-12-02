#!/usr/bin/env bash
# Zero-to-local-run for Linux and macOS.
# Finds Node.js >= 20 (or downloads a portable copy into .runtime/), installs the
# npm packages, then starts the game server on JSON storage in .local/.
# Windows: use run.bat (or run.ps1) instead.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$ROOT/mongchiton-runtime"
RUNTIME="$ROOT/.runtime"
DATA="$ROOT/.local"
NODE_MAJOR="${NODE_MAJOR:-24}"
PORT="${PORT:-3100}"
OPEN_BROWSER=1 OPEN_LOGIN_MODE=0 RESET=0 RUN_TESTS=0 PORTABLE_NODE=0

usage() {
  cat <<EOF
Usage: ./run.sh [options]

  --port N          HTTP port (default 3100, or \$PORT)
  --open-login      Name-only dev login at /choi/ (no account or password)
  --no-browser      Don't open a browser
  --reset           Delete the local game data (.local/state.json) first
  --test            Run the test suite instead of the server
  --portable-node   Use a downloaded Node.js even if one is installed
  -h, --help        Show this help

Environment: NODE_MAJOR (Node.js major version to download, default 24).
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --port) [ $# -ge 2 ] || { usage; exit 2; }; PORT="$2"; shift ;;
    --port=*) PORT="${1#*=}" ;;
    --open-login) OPEN_LOGIN_MODE=1 ;;
    --no-browser) OPEN_BROWSER=0 ;;
    --reset) RESET=1 ;;
    --test) RUN_TESTS=1 ;;
    --portable-node) PORTABLE_NODE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

log() { printf '\033[36m[vlcm]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[vlcm] %s\033[0m\n' "$*" >&2; exit 1; }

case "$PORT" in ''|*[!0-9]*) die "Invalid port: $PORT" ;; esac
[ -d "$APP" ] || die "Missing $APP. Run this script from the repository root."

node_ok() { "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' >/dev/null 2>&1; }

download() {
  if command -v curl >/dev/null 2>&1; then curl -fL --retry 3 --progress-bar "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then wget -q --show-progress -O "$2" "$1"
  else die "Need curl or wget to download Node.js."; fi
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

install_portable_node() {
  local os arch base tmp file expected
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    MINGW*|MSYS*|CYGWIN*) die "On Windows, run run.bat instead." ;;
    *) die "Unsupported OS: $(uname -s). Install Node.js >= 20 yourself and re-run." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    armv7l) arch=armv7l ;;
    *) die "Unsupported CPU: $(uname -m). Install Node.js >= 20 yourself and re-run." ;;
  esac
  base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  tmp="$RUNTIME/.download"
  rm -rf "$tmp" && mkdir -p "$tmp"
  log "Downloading Node.js ${NODE_MAJOR}.x ($os-$arch) into .runtime/ ..."
  download "$base/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
  file="$(grep -Eo "node-v[0-9.]+-${os}-${arch}\.tar\.gz$" "$tmp/SHASUMS256.txt" | head -n1 || true)"
  [ -n "$file" ] || die "No Node.js ${NODE_MAJOR}.x build for $os-$arch."
  expected="$(grep -E "  ${file}\$" "$tmp/SHASUMS256.txt" | cut -d' ' -f1)"
  download "$base/$file" "$tmp/$file"
  [ "$(sha256 "$tmp/$file")" = "$expected" ] || die "Checksum mismatch for $file. Download aborted."
  tar -xzf "$tmp/$file" -C "$tmp"
  rm -rf "$RUNTIME/node"
  mv "$tmp/${file%.tar.gz}" "$RUNTIME/node"
  rm -rf "$tmp"
  node_ok "$RUNTIME/node/bin/node" || die "The downloaded Node.js does not run on this system (musl/Alpine?). Install Node.js >= 20 yourself."
}

# 1. Node.js
if [ "$PORTABLE_NODE" = 0 ] && command -v node >/dev/null 2>&1 && node_ok node; then
  :
else
  node_ok "$RUNTIME/node/bin/node" 2>/dev/null || install_portable_node
  export PATH="$RUNTIME/node/bin:$PATH"
fi
log "Node.js $(node -v) ($(command -v node))"

# 2. npm packages (re-installed only when package-lock.json changes)
cd "$APP"
LOCK_HASH="$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync("package-lock.json")).digest("hex"))')"
STAMP="node_modules/.vlcm-lock-hash"
if [ ! -f "$STAMP" ] || [ "$(cat "$STAMP")" != "$LOCK_HASH" ]; then
  log "Installing npm packages ..."
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund
  printf '%s' "$LOCK_HASH" > "$STAMP"
fi

if [ "$RUN_TESTS" = 1 ]; then
  log "Running tests ..."
  exec npm test
fi

# 3. Local storage and environment (never the production MySQL/Redis)
mkdir -p "$DATA"
if [ "$RESET" = 1 ]; then
  rm -f "$DATA/state.json" "$DATA/state.json.tmp"
  log "Local game data deleted."
fi
export PORT STATE_FILE="$DATA/state.json" MYSQL_URL= REDIS_URL=
if [ "$OPEN_LOGIN_MODE" = 1 ]; then export OPEN_LOGIN=1; URL="http://localhost:$PORT/choi/"
else unset OPEN_LOGIN; URL="http://localhost:$PORT/"; fi
# Admin panel token: generated once into .local/admin-token unless ADMIN_TOKEN is already set.
if [ -z "${ADMIN_TOKEN:-}" ]; then
  if [ ! -s "$DATA/admin-token" ]; then
    (umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(24).toString("hex"))' > "$DATA/admin-token")
  fi
  ADMIN_TOKEN="$(cat "$DATA/admin-token")"
fi
export ADMIN_TOKEN
unset ADMIN_REMOTE

node -e 'const s=require("net").createServer();s.once("error",()=>process.exit(1));s.listen(+process.argv[1],"127.0.0.1",()=>s.close())' "$PORT" \
  || die "Port $PORT is in use. Choose another: ./run.sh --port 3200"

# 4. Run
log "Data:     $STATE_FILE"
if [ "$OPEN_LOGIN_MODE" = 1 ]; then
  log "Game:     $URL  (type any account name)"
else
  log "Register: http://localhost:$PORT/dang-ky/"
  log "Login:    $URL"
fi
log "Admin:    http://localhost:$PORT/admin/  (token: $ADMIN_TOKEN)"
log "Stop with Ctrl+C."

if [ "$OPEN_BROWSER" = 1 ] && { [ "$(uname -s)" = Darwin ] || [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; }; then
  (
    for _ in $(seq 1 60); do
      if node -e 'fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' "http://127.0.0.1:$PORT/healthz" 2>/dev/null; then
        if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL"; elif command -v open >/dev/null 2>&1; then open "$URL"; fi
        exit 0
      fi
      sleep 0.5
    done
  ) >/dev/null 2>&1 &
fi

exec node server/index.cjs
