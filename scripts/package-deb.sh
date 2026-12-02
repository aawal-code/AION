#!/usr/bin/env bash
# Builds dist/aion-linux.deb from dist/aion-linux. Free tooling: dpkg-deb only.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=dist/aion-linux
[ -f "$BIN" ] || { echo "missing $BIN (run: node scripts/build-exe.mjs --target linux)"; exit 1; }
command -v dpkg-deb >/dev/null || { echo "missing dpkg-deb"; exit 1; }
VER=$(grep -m1 '"version"' package.json | cut -d'"' -f4 | tr '-' '~')
PKG=dist/deb/aion
rm -rf "$PKG" dist/aion-linux.deb
mkdir -p "$PKG/DEBIAN" "$PKG/usr/bin" \
  "$PKG/usr/share/applications" \
  "$PKG/usr/share/icons/hicolor/512x512/apps" \
  "$PKG/usr/share/icons/hicolor/192x192/apps"
cp "$BIN" "$PKG/usr/bin/aion"
chmod 755 "$PKG/usr/bin/aion"
cp public/icon-512.png "$PKG/usr/share/icons/hicolor/512x512/apps/aion.png"
cp public/icon-192.png "$PKG/usr/share/icons/hicolor/192x192/apps/aion.png"
cat > "$PKG/usr/share/applications/aion.desktop" <<'D'
[Desktop Entry]
Name=AION
Comment=AION host: one run sets everything up
Exec=aion
Icon=aion
Type=Application
Categories=Utility;
Terminal=false
D
cat > "$PKG/DEBIAN/control" <<C
Package: aion
Version: $VER
Architecture: amd64
Maintainer: AION
Section: utils
Priority: optional
Depends: libwebkit2gtk-4.1-0
Description: AION - one file, whole setup
 Double-click or run aion: it installs itself, starts at login in the
 background, sets up Tailscale if missing and opens the app.
 Run 'aion --uninstall' to remove it.
C
cat > "$PKG/DEBIAN/postinst" <<'P'
#!/bin/sh
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database /usr/share/applications || true
fi
exit 0
P
chmod 755 "$PKG/DEBIAN/postinst"
dpkg-deb --build "$PKG" dist/aion-linux.deb
echo "built dist/aion-linux.deb ($(du -m dist/aion-linux.deb | cut -f1) MB)"
