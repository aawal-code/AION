#!/usr/bin/env bash
# Builds dist/aion.dmg (with AION.app inside) from dist/aion-mac.
# macOS only: uses sips, iconutil, hdiutil, codesign - all built in, all free.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=dist/aion-mac
[ -f "$BIN" ] || { echo "missing $BIN (run: node scripts/build-exe.mjs --target mac)"; exit 1; }
[ "$(uname -s)" = "Darwin" ] || { echo "dmg packaging needs macOS"; exit 1; }
APP=dist/AION.app
rm -rf "$APP" dist/dmg dist/aion.dmg dist/AION.iconset
# macOS runners are short on disk: drop build intermediates we no longer need
rm -rf node_modules dist/aion.cjs dist/sea-config.json dist/sea.blob
df -h / /System/Volumes/Data 2>/dev/null || df -h
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" dist/dmg dist/AION.iconset
cp "$BIN" "$APP/Contents/MacOS/aion"
chmod 755 "$APP/Contents/MacOS/aion"
# .icns icon from the existing 1024px PNG
for s in 16 32 128 256 512; do
  sips -z "$s" "$s" public/brand/icon-1024.png --out "dist/AION.iconset/icon_${s}x${s}.png" >/dev/null
  d=$((s * 2))
  sips -z "$d" "$d" public/brand/icon-1024.png --out "dist/AION.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns dist/AION.iconset -o "$APP/Contents/Resources/aion.icns"
cat > "$APP/Contents/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>AION</string>
  <key>CFBundleDisplayName</key><string>AION</string>
  <key>CFBundleIdentifier</key><string>app.aion.host</string>
  <key>CFBundleExecutable</key><string>aion</string>
  <key>CFBundleIconFile</key><string>aion</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1.0.0</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
</dict>
</plist>
P
# ad-hoc sign so macOS treats the bundle consistently (still shows the unsigned-app warning on first open)
codesign --force --deep --sign - "$APP" || true
cp -R "$APP" dist/dmg/
ln -s /Applications dist/dmg/Applications
hdiutil create -volname AION -srcfolder dist/dmg -ov -format UDZO dist/aion.dmg
echo "built dist/aion.dmg ($(du -m dist/aion.dmg | cut -f1) MB)"
