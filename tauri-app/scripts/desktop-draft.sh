#!/usr/bin/env bash
set -euo pipefail
node - <<'JS'
const fs = require('node:fs')
const ver = process.env.RELEASE_VERSION
const tag = process.env.RELEASE_TAG
const repo = process.env.RELEASE_REPO
const base = `https://github.com/${repo}/releases/download/${tag}`
const candidates = {
  'darwin-aarch64': `boxplayer-${ver}-mac-arm64.app.tar.gz`,
  'darwin-x86_64': `boxplayer-${ver}-mac-x64.app.tar.gz`,
  'windows-x86_64': `boxplayer-${ver}-win-x64.exe`,
  'windows-aarch64': `boxplayer-${ver}-win-arm64.exe`,
  'linux-x86_64': `boxplayer-${ver}-linux-x86_64.AppImage`,
  'linux-aarch64': `boxplayer-${ver}-linux-arm64.AppImage`,
}
const platforms = {}
for (const [target, file] of Object.entries(candidates)) {
  const sigPath = `${file}.sig`
  if (fs.existsSync(file) && fs.statSync(file).size && fs.existsSync(sigPath) && fs.readFileSync(sigPath, 'utf8').trim()) {
    platforms[target] = {
      url: `${base}/${file}`,
      signature: fs.readFileSync(sigPath, 'utf8').trim(),
    }
  }
}
if (Object.keys(platforms).length !== 6) throw new Error('Expected all six updater signatures')
const manifest = {
  version: ver,
  notes: fs.readFileSync(process.env.RELEASE_NOTES, 'utf8').replace(/^<!-- tauri-release-notes: .* -->\n\n/, ''),
  pub_date: new Date().toISOString(),
  platforms,
}
fs.writeFileSync('latest.json', JSON.stringify(manifest, null, 2) + '\n')
console.log('Generated latest.json for targets:', Object.keys(platforms).join(', '))
JS
sha_inputs=(boxplayer-* LICENSE THIRD_PARTY_NOTICES.md)
if [[ -f latest.json ]]; then
  sha_inputs+=(latest.json)
fi
shasum -a 256 "${sha_inputs[@]}" > SHA256SUMS.txt
TAG="$RELEASE_TAG"
PRERELEASE_FLAG=""
if [[ "$PRERELEASE" == "true" ]]; then
  PRERELEASE_FLAG="--prerelease"
fi
if gh release view "$TAG" --repo "$RELEASE_REPO" >/dev/null 2>&1; then
  if ! gh release view "$TAG" --repo "$RELEASE_REPO" --json isDraft,targetCommitish | \
    jq -e --arg sha "$RELEASE_SOURCE" '.isDraft and .targetCommitish == $sha'; then
    echo "Release $TAG must be a draft for this exact source" >&2
    exit 1
  fi
  gh release edit "$TAG" --repo "$RELEASE_REPO" --notes-file "$RELEASE_NOTES"
  gh release upload "$TAG" --repo "$RELEASE_REPO" --clobber ./*
else
  gh release create "$TAG" --repo "$RELEASE_REPO" \
    --target "$RELEASE_SOURCE" \
    --title "BoxPlayer ${TAG}" \
    --notes-file "$RELEASE_NOTES" \
    --draft ${PRERELEASE_FLAG} \
    ./*
fi
