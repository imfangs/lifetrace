#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_DEST="${APP_DEST:-/Applications/Lifetrace.app}"
BUNDLE_ID="${APP_BUNDLE_ID:-dev.lifetrace.app}"
SIGN_IDENTITY="${SIGN_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null | grep -o '"Apple Development: [^"]*"' | head -1 | tr -d '"')}"
VERSION="$(rg -o 'lifetraceVersion = "[^"]+"' "$REPO_DIR/Sources/LifetraceCore/Event.swift" | cut -d'"' -f2 || echo '0.3.0')"

cd "$REPO_DIR"
swift build -c release --product LifetraceApp

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

# Generate macOS .icns icon
swift "$REPO_DIR/scripts/make_icon.swift" "$TMP_DIR/icon_1024.png"
ICONSET="$TMP_DIR/AppIcon.iconset"
mkdir -p "$ICONSET"
for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$TMP_DIR/icon_1024.png" --out "$ICONSET/icon_${sz}x${sz}.png" >/dev/null
  dbl=$((sz * 2))
  sips -z "$dbl" "$dbl" "$TMP_DIR/icon_1024.png" --out "$ICONSET/icon_${sz}x${sz}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$TMP_DIR/AppIcon.icns"

STAGE="$TMP_DIR/Lifetrace.app"
mkdir -p "$STAGE/Contents/MacOS" "$STAGE/Contents/Resources"
cp "$REPO_DIR/.build/release/LifetraceApp" "$STAGE/Contents/MacOS/LifetraceApp"
chmod 755 "$STAGE/Contents/MacOS/LifetraceApp"
cp "$TMP_DIR/AppIcon.icns" "$STAGE/Contents/Resources/AppIcon.icns"

cat > "$STAGE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key><string>zh_CN</string>
  <key>CFBundleDisplayName</key><string>Lifetrace</string>
  <key>CFBundleExecutable</key><string>LifetraceApp</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>Lifetrace</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${VERSION}</string>
  <key>CFBundleVersion</key><string>${VERSION}</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict>
</plist>
EOF
plutil -lint "$STAGE/Contents/Info.plist" >/dev/null

codesign --force --deep --identifier "$BUNDLE_ID" --sign "${SIGN_IDENTITY:--}" "$STAGE"
codesign --verify --deep --strict "$STAGE"

rm -rf "$APP_DEST"
mv "$STAGE" "$APP_DEST"
echo "Installed $APP_DEST (signed with: ${SIGN_IDENTITY:-ad-hoc})"
