#!/usr/bin/env bash
# Installs AION as a systemd system service: starts at boot, keeps running with nobody logged in.
# Usage: sudo ./scripts/service/install-linux.sh [--priority 50] [--name "Home server"]
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
PRIORITY=50; NAME="$(hostname)"; PUBLIC_URL=""
while [ $# -gt 0 ]; do case "$1" in --priority) PRIORITY="$2"; shift 2;; --name) NAME="$2"; shift 2;; --public-url) PUBLIC_URL="$2"; shift 2;; *) echo "Unknown option $1"; exit 1;; esac; done
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_USER="${SUDO_USER:-root}"
NODE_BIN="$(command -v node || true)"; [ -n "$NODE_BIN" ] || { echo "Node.js 22+ is required (https://nodejs.org)."; exit 1; }
"$NODE_BIN" -e 'process.exit(parseInt(process.versions.node)>=22?0:1)' || { echo "Node.js 22 or newer is required."; exit 1; }
mkdir -p "$APP_DIR/data"; chown -R "$RUN_USER" "$APP_DIR/data"
cat > /etc/systemd/system/aion.service <<UNIT
[Unit]
Description=AION host
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
User=$RUN_USER
WorkingDirectory=$APP_DIR
Environment=AION_BIND_HOST=tailscale
Environment=AION_NODE_PRIORITY=$PRIORITY
Environment=AION_NODE_NAME=$NAME
${PUBLIC_URL:+Environment=AION_PUBLIC_URL=$PUBLIC_URL
}ExecStart=$NODE_BIN src/server.js
Restart=always
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now aion.service
sleep 2
echo "AION is running as a service (user: $RUN_USER), reachable on this machine and over Tailscale."
echo "Owner login link (this machine only, 10 minutes):"
cat "$APP_DIR/data/owner-login-url.txt" 2>/dev/null || journalctl -u aion -n 20 --no-pager | grep -A1 'OWNER LOGIN' || true
echo "Logs: journalctl -u aion -f"
