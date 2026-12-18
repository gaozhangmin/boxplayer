#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${CSC_LINK:?}" "${CSC_KEY_PASSWORD:?}" "${APPLE_ID:?}" "${APPLE_PASSWORD:?}" "${APPLE_TEAM_ID:?}" "${TAURI_SIGNING_PRIVATE_KEY:?}"
work=$(mktemp -d "$RUNNER_TEMP/desktop-sign.XXXXXXXX")
chain="$work/build.keychain-db"
password=$(openssl rand -hex 32)
# Specify the temporary keychain explicitly. Never replace the user's search list.
cleanup() {
  security delete-keychain "$chain" || true
  rm -f "$work/certificate.p12"
  rmdir "$work" || true
}
trap cleanup EXIT
security create-keychain -p "$password" "$chain"
security set-keychain-settings -lut 3600 "$chain"
security unlock-keychain -p "$password" "$chain"
printf '%s' "$CSC_LINK" | tr -d '[:space:]' | base64 -D > "$work/certificate.p12"
security import "$work/certificate.p12" -P "$CSC_KEY_PASSWORD" -f pkcs12 -T /usr/bin/codesign -k "$chain"
rm -f "$work/certificate.p12"
unset CSC_LINK CSC_KEY_PASSWORD
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$chain" >/dev/null
identity=$(security find-identity -v -p codesigning "$chain" | awk -F'"' '/Developer ID Application/{print $2; exit}')
[[ "$identity" == *"($APPLE_TEAM_ID)" ]]
out=.local/release-artifacts
mkdir -p "$out"
base="$out/boxplayer-$RELEASE_VERSION-mac-$RELEASE_ARCH"
app=src-tauri/target/release/bundle/macos/BoxPlayer.app
for exe in boxplayer boxplayer-host; do
  test -x "$app/Contents/MacOS/$exe"
  lipo "$app/Contents/MacOS/$exe" -verify_arch "$(uname -m)"
done
sign=(codesign --force --timestamp --keychain "$chain" --sign "$identity")
sign_retry() {
  local attempt
  for attempt in 1 2 3 4; do
    if "${sign[@]}" "$@"; then
      return 0
    fi
    if (( attempt == 4 )); then
      return 1
    fi
    sleep $(( attempt * 3 ))
  done
}
for lib in "$app/Contents/Resources/runtime/"*.dylib; do
  sign_retry --options runtime "$lib"
done
sign_retry --options runtime "$app/Contents/MacOS/boxplayer-host"
sign_retry --options runtime --entitlements src-tauri/entitlements.mac.plist "$app"
codesign --verify --deep --strict "$app"
COPYFILE_DISABLE=1 tar -czf "$base.app.tar.gz" -C "$(dirname "$app")" BoxPlayer.app
pnpm tauri signer sign "$base.app.tar.gz"
test -s "$base.app.tar.gz.sig"
hdiutil create -volname BoxPlayer -srcfolder "$app" -format UDZO "$base.dmg"
sign_retry "$base.dmg"
xcrun notarytool submit "$base.dmg" --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait
xcrun stapler staple "$base.dmg"
spctl --assess --type open --context context:primary-signature -v "$base.dmg"
