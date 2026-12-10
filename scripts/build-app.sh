#!/bin/bash
# Assemble a minimal macOS .app bundle that invokes scripts/launch.sh.
# Drops the result at ~/Desktop/ScaleSync.app — double-click to start the
# dev server and open the app in a chromeless Chrome window.

set -e

# Repo root = one level up from this script, wherever the folder lives.
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${HOME}/Desktop/ScaleSync.app"
LAUNCHER="${APP_DIR}/scripts/launch.sh"
BUNDLE_ID="com.scalesync.launcher"

if [ ! -f "${LAUNCHER}" ]; then
  echo "launcher script missing at ${LAUNCHER}" >&2
  exit 1
fi

# Replace an older ScaleSync icon, but never delete some other app that
# happens to have the same name.
if [ -e "${OUT}" ]; then
  EXISTING_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "${OUT}/Contents/Info.plist" 2>/dev/null || true)"
  if [ "${EXISTING_ID}" != "${BUNDLE_ID}" ]; then
    echo "A different app named ScaleSync.app is already on the Desktop. Rename or move it, then try again." >&2
    exit 1
  fi
fi

# Build next to the target, then swap it in, so a failure never leaves a
# half-built icon on the Desktop.
STAGE="$(mktemp -d "${HOME}/Desktop/.ScaleSync-build.XXXXXX")"
trap 'rm -rf "${STAGE}"' EXIT
BUNDLE="${STAGE}/ScaleSync.app"
mkdir -p "${BUNDLE}/Contents/MacOS" "${BUNDLE}/Contents/Resources"

# Embed the launcher INSIDE the bundle with the repo path baked in. macOS TCC
# blocks .app bundles from exec-ing scripts elsewhere in user folders, so a
# shim that calls ~/Desktop/.../launch.sh hits "Operation not permitted".
LAUNCHER_SRC="$(cat "${LAUNCHER}")"
printf '%s\n' "${LAUNCHER_SRC//__SCALESYNC_APP_DIR__/${APP_DIR}}" > "${BUNDLE}/Contents/MacOS/ScaleSync"
chmod +x "${BUNDLE}/Contents/MacOS/ScaleSync"

# Info.plist — bare minimum metadata for macOS to treat this as an app.
cat > "${BUNDLE}/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>ScaleSync</string>
  <key>CFBundleDisplayName</key>
  <string>ScaleSync</string>
  <key>CFBundleExecutable</key>
  <string>ScaleSync</string>
  <key>CFBundleIdentifier</key>
  <string>com.scalesync.launcher</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>LSUIElement</key>
  <false/>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

# Copy icon if present; otherwise the app uses the generic macOS icon.
ICON_SRC="${APP_DIR}/scripts/AppIcon.icns"
if [ -f "${ICON_SRC}" ]; then
  cp "${ICON_SRC}" "${BUNDLE}/Contents/Resources/AppIcon.icns"
fi

# Clear Gatekeeper quarantine so it launches without the "from the internet"
# prompt, since we built it locally.
xattr -cr "${BUNDLE}" 2>/dev/null || true

rm -rf "${OUT}"
mv "${BUNDLE}" "${OUT}"
# Nudge Finder to pick up the icon right away.
touch "${OUT}"

echo "Built: ${OUT}"
echo "Double-click it on the Desktop to launch ScaleSync."
