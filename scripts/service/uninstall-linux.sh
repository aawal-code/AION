#!/usr/bin/env bash
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
systemctl disable --now aion.service 2>/dev/null || true
rm -f /etc/systemd/system/aion.service; systemctl daemon-reload
echo "AION service removed. Your data/ folder was left in place."
