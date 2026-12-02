#!/usr/bin/env bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
launchctl bootout system /Library/LaunchDaemons/com.aion.host.plist 2>/dev/null || true
rm -f /Library/LaunchDaemons/com.aion.host.plist
echo "AION daemon removed. Your data/ folder was left in place."
