#!/usr/bin/env bash
# Builds dist/aion-linux.AppImage from dist/aion-linux.
# Free tooling: appimagetool from the official AppImage GitHub releases.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=dist/aion-linux
[ -f "$BIN" ] || { echo "missing $BIN (run: node scripts/build-exe.mjs --target linux)"; exit 1; }
APP=dist/AppDir
rm -rf "$APP" dist/aion-linux.AppImage dist/appimagetool
mkdir -p "$APP/usr/bin" "$APP/usr/share/icons/hicolor/512x512/apps"

cp "$BIN" "$APP/usr/bin/aion"
chmod 755 "$APP/usr/bin/aion"
cp public/icon-512.png "$APP/usr/share/icons/hicolor/512x512/apps/aion.png"
cp public/icon-512.png "$APP/aion.png"

cat > "$APP/aion.desktop" <<'D'
[Desktop Entry]
Name=AION
Comment=AION host: one run sets everything up
Exec=aion
Icon=aion
Type=Application
Categories=Utility;
Terminal=false
D

cat > "$APP/AppRun" <<'R'
#!/bin/sh
exec "$APPDIR/usr/bin/aion" "$@"
R
chmod 755 "$APP/AppRun"

curl -fsSL -o dist/appimagetool https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage
chmod +x dist/appimagetool
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 dist/appimagetool "$APP" dist/aion-linux.AppImage
echo "built dist/aion-linux.AppImage ($(du -m dist/aion-linux.AppImage | cut -f1) MB)"
