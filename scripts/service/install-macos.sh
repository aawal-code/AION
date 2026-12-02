#!/usr/bin/env bash
# Installs AION as a launchd daemon: starts at boot, runs with nobody logged in.
# Usage: sudo ./scripts/service/install-macos.sh [--priority 50] [--name "Mac mini"]
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
PRIORITY=50; NAME="$(scutil --get ComputerName 2>/dev/null || hostname)"; PUBLIC_URL=""
while [ $# -gt 0 ]; do case "$1" in --priority) PRIORITY="$2"; shift 2;; --name) NAME="$2"; shift 2;; --public-url) PUBLIC_URL="$2"; shift 2;; *) echo "Unknown option $1"; exit 1;; esac; done
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_USER="${SUDO_USER:-root}"
NODE_BIN="$(sudo -u "$RUN_USER" bash -lc 'command -v node' || true)"; [ -n "$NODE_BIN" ] || { echo "Node.js 22+ is required (https://nodejs.org)."; exit 1; }
"$NODE_BIN" -e 'process.exit(parseInt(process.versions.node)>=22?0:1)' || { echo "Node.js 22 or newer is required."; exit 1; }
mkdir -p "$APP_DIR/data"; chown -R "$RUN_USER" "$APP_DIR/data"
PLIST=/Library/LaunchDaemons/com.aion.host.plist
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.aion.host</string>
  <key>UserName</key><string>$RUN_USER</string>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>ProgramArguments</key><array><string>$NODE_BIN</string><string>src/server.js</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>AION_BIND_HOST</key><string>tailscale</string>
    <key>AION_NODE_PRIORITY</key><string>$PRIORITY</string>
    <key>AION_NODE_NAME</key><string>$NAME</string>
$([ -n "$PUBLIC_URL" ] && printf '    <key>AION_PUBLIC_URL</key><string>%s</string>\n' "$PUBLIC_URL")
  </dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$APP_DIR/data/aion.log</string>
  <key>StandardErrorPath</key><string>$APP_DIR/data/aion.log</string>
</dict></plist>
PL
chown root:wheel "$PLIST"; chmod 644 "$PLIST"
launchctl bootout system "$PLIST" 2>/dev/null || true
launchctl bootstrap system "$PLIST"
sleep 2
echo "AION is running as a launch daemon. Owner login link (this Mac only, 10 minutes):"
cat "$APP_DIR/data/owner-login-url.txt" 2>/dev/null || echo "See $APP_DIR/data/aion.log"
