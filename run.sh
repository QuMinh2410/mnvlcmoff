#!/usr/bin/env bash
# Chạy server ngay trên Linux và macOS, không cần cài gì trước.
# Tìm Node.js >= 20 (hoặc tải bản gọn vào .runtime/), cài gói npm,
# rồi khởi động server với dữ liệu JSON trong .local/.
# Windows: dùng run.bat (hoặc run.ps1).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$ROOT/mongchiton-runtime"
RUNTIME="$ROOT/.runtime"
DATA="$ROOT/.local"
NODE_MAJOR="${NODE_MAJOR:-24}"
PORT="${PORT:-3100}"
OPEN_BROWSER=1 OPEN_LOGIN_MODE=0 RESET=0 RUN_TESTS=0 PORTABLE_NODE=0 OFFLINE_MODE=0

usage() {
  cat <<EOF
Cách dùng: ./run.sh [tuỳ chọn]

  --port N          Cổng HTTP (mặc định 3100, hoặc \$PORT)
  --open-login      Vào thẳng bằng tên ở /choi/ (khỏi tài khoản, khỏi mật khẩu)
  --no-browser      Không tự mở trình duyệt
  --reset           Xoá dữ liệu game local (.local/state.json) trước khi chạy
  --test            Chạy bộ test thay vì chạy server
  --portable-node   Dùng Node.js tải về kể cả khi máy đã có sẵn
  --offline         Không tải gì từ CDN gốc: file thiếu trả 404 (OFFLINE=1)
  -h, --help        Hiện trợ giúp này

Biến môi trường: NODE_MAJOR (phiên bản Node.js sẽ tải, mặc định 24).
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
    --offline) OFFLINE_MODE=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Tuỳ chọn không hợp lệ: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

log() { printf '\033[36m[vlcm]\033[0m %s\n' "$*"; }
die() { printf '\033[31m[vlcm] %s\033[0m\n' "$*" >&2; exit 1; }

case "$PORT" in ''|*[!0-9]*) die "Cổng không hợp lệ: $PORT" ;; esac
[ "$PORT" -ge 1 ] && [ "$PORT" -le 65535 ] || die "Cổng phải nằm trong khoảng 1–65535: $PORT"
[ -d "$APP" ] || die "Không thấy $APP. Hãy chạy script này từ thư mục gốc của repo."

node_ok() { "$1" -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' >/dev/null 2>&1; }

download() {
  if command -v curl >/dev/null 2>&1; then curl -fL --retry 3 --progress-bar "$1" -o "$2"
  elif command -v wget >/dev/null 2>&1; then wget -q --show-progress -O "$2" "$1"
  else die "Cần curl hoặc wget để tải Node.js."; fi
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
    MINGW*|MSYS*|CYGWIN*) die "Trên Windows hãy chạy run.bat." ;;
    *) die "Hệ điều hành không hỗ trợ: $(uname -s). Hãy tự cài Node.js >= 20 rồi chạy lại." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    armv7l) arch=armv7l ;;
    *) die "CPU không hỗ trợ: $(uname -m). Hãy tự cài Node.js >= 20 rồi chạy lại." ;;
  esac
  base="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
  tmp="$RUNTIME/.download"
  rm -rf "$tmp" && mkdir -p "$tmp"
  log "Đang tải Node.js ${NODE_MAJOR}.x ($os-$arch) vào .runtime/ ..."
  download "$base/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
  file="$(grep -Eo "node-v[0-9.]+-${os}-${arch}\.tar\.gz$" "$tmp/SHASUMS256.txt" | head -n1 || true)"
  [ -n "$file" ] || die "Không có bản Node.js ${NODE_MAJOR}.x cho $os-$arch."
  expected="$(grep -E "  ${file}\$" "$tmp/SHASUMS256.txt" | cut -d' ' -f1)"
  download "$base/$file" "$tmp/$file"
  [ "$(sha256 "$tmp/$file")" = "$expected" ] || die "Sai mã kiểm tra của $file. Đã huỷ tải."
  tar -xzf "$tmp/$file" -C "$tmp"
  rm -rf "$RUNTIME/node"
  mv "$tmp/${file%.tar.gz}" "$RUNTIME/node"
  rm -rf "$tmp"
  node_ok "$RUNTIME/node/bin/node" || die "Bản Node.js vừa tải không chạy được trên máy này (musl/Alpine?). Hãy tự cài Node.js >= 20."
}

# 1. Node.js
if [ "$PORTABLE_NODE" = 0 ] && command -v node >/dev/null 2>&1 && node_ok node; then
  :
else
  node_ok "$RUNTIME/node/bin/node" 2>/dev/null || install_portable_node
  export PATH="$RUNTIME/node/bin:$PATH"
fi
log "Node.js $(node -v) ($(command -v node))"

# 2. Gói npm (chỉ cài lại khi package-lock.json đổi)
cd "$APP"
LOCK_HASH="$(node -e 'process.stdout.write(require("crypto").createHash("sha256").update(require("fs").readFileSync("package-lock.json")).digest("hex"))')"
STAMP="node_modules/.vlcm-lock-hash"
if [ ! -f "$STAMP" ] || [ "$(cat "$STAMP")" != "$LOCK_HASH" ]; then
  log "Đang cài gói npm ..."
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund
  printf '%s' "$LOCK_HASH" > "$STAMP"
fi

if [ "$RUN_TESTS" = 1 ]; then
  log "Đang chạy test ..."
  exec npm test
fi

# 3. Lưu trữ và môi trường local (tuyệt đối không đụng MySQL/Redis production)
mkdir -p "$DATA"
if [ "$RESET" = 1 ]; then
  rm -f "$DATA/state.json" "$DATA/state.json.tmp"
  log "Đã xoá dữ liệu game local."
fi
export PORT STATE_FILE="$DATA/state.json" MYSQL_URL= REDIS_URL=
if [ "$OPEN_LOGIN_MODE" = 1 ]; then export OPEN_LOGIN=1; URL="http://localhost:$PORT/choi/"
else unset OPEN_LOGIN; URL="http://localhost:$PORT/"; fi
# Trang quản trị không cần mã: server chỉ lắng nghe trên 127.0.0.1 và chỉ nhận trang từ chính máy này.
export ADMIN_LOCAL=1
if [ "$OFFLINE_MODE" = 1 ]; then export OFFLINE=1; else unset OFFLINE; fi
unset ADMIN_REMOTE

node -e 'const s=require("net").createServer();s.once("error",()=>process.exit(1));s.listen(+process.argv[1],"127.0.0.1",()=>s.close())' "$PORT" \
  || die "Cổng $PORT đang bị chiếm. Hãy chọn cổng khác: ./run.sh --port 3200"

# 4. Khởi động
log "Dữ liệu:  $STATE_FILE"
if [ "$OPEN_LOGIN_MODE" = 1 ]; then
  log "Vào game: $URL  (gõ tên tài khoản bất kỳ)"
else
  log "Đăng ký:  http://localhost:$PORT/dang-ky/"
  log "Đăng nhập: $URL"
fi
log "Quản trị: http://localhost:$PORT/admin/  (không cần mã trên máy này)"
log "Nhấn Ctrl+C để dừng."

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
