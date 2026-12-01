#!/usr/bin/env bash
# Install or update the mongchiton systemd service from this checkout.
# Usage: sudo deploy/install-service.sh [--start]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
command -v node >/dev/null || { echo "node not found: install Node.js >= 20 first" >&2; exit 1; }
major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 20 ] || { echo "Node.js >= 20 required (found $(node -v))" >&2; exit 1; }
[ -d "$here/../node_modules" ] || { echo "Run 'npm ci' in $(dirname "$here") first" >&2; exit 1; }
install -m 0644 "$here/mongchiton.service" /etc/systemd/system/mongchiton.service
systemctl daemon-reload
systemctl enable mongchiton
if [ "${1:-}" = "--start" ]; then systemctl restart mongchiton; systemctl --no-pager status mongchiton | head -5; fi
