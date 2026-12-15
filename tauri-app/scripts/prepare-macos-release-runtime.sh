#!/usr/bin/env bash
set -euo pipefail

scripts="$(cd "$(dirname "$0")" && pwd)"
runtime="$1"
mkdir -p "$runtime"
runtime="$(cd "$runtime" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"

# The upstream macvk backend needs Frame's NSView embedding patch to render
# inside the application window. Both inputs are pinned and checksum-verified.
curl -fsSL --retry 3 --connect-timeout 20 --max-time 300 -o mpv.tar.gz \
  https://codeload.github.com/mpv-player/mpv/tar.gz/refs/tags/v0.41.0
wid_rev=a65601039f4a37f0465f92f1f8b45ac41511c646
wid_patch=patches/mpv-0.41.0-macos-wid-embedding.patch
curl -fsSL --retry 2 --connect-timeout 15 --max-time 60 -o macos-wid.patch \
  "https://raw.githubusercontent.com/risenxxx/frame-player/$wid_rev/$wid_patch" ||
  curl -fsSL --retry 2 --connect-timeout 15 --max-time 60 -o macos-wid.patch \
    "https://cdn.jsdelivr.net/gh/risenxxx/frame-player@$wid_rev/$wid_patch"
shasum -a 256 -c <<'CHECKSUMS'
ee21092a5ee427353392360929dc64645c54479aefdb5babc5cfbb5fad626209  mpv.tar.gz
355f994299b9ff26e9e28efc1d5b7a89f0725d5cb6ef808da165d99f7e383451  macos-wid.patch
CHECKSUMS
tar -xzf mpv.tar.gz
cd mpv-0.41.0
git apply ../macos-wid.patch
git apply "$scripts/mpv-0.41.0-coreaudio-dolby.patch"
meson setup build \
  -Dbuildtype=release -Dlibmpv=true -Dcplayer=false \
  -Dlibbluray=enabled -Dcocoa=enabled -Dvulkan=enabled -Dswift-build=enabled
meson compile -C build
cp -L build/libmpv.2.dylib "$runtime/libmpv.dylib"
cp -L "$(brew --prefix molten-vk)/lib/libMoltenVK.dylib" "$runtime/"
chmod u+w "$runtime/libmpv.dylib" "$runtime/libMoltenVK.dylib"

dylibbundler -of -b -x "$runtime/libmpv.dylib" -x "$runtime/libMoltenVK.dylib" \
  -d "$runtime/" -p '@loader_path/'
for library in "$runtime/"*.dylib; do
  count="$(otool -l "$library" | awk '$1=="path" && $2=="@loader_path/" {count++} END {print count+0}')"
  if (( count > 1 )); then
    chmod u+w "$library"
    while (( count > 1 )); do
      install_name_tool -delete_rpath '@loader_path/' "$library"
      count=$((count - 1))
    done
  fi
  codesign --force --sign - "$library"
done

python3 - "$runtime" "$(brew --prefix molten-vk)" <<'PY'
import json
import sys
from pathlib import Path

runtime, molten_vk = map(Path, sys.argv[1:])
config = json.loads((molten_vk / "etc/vulkan/icd.d/MoltenVK_icd.json").read_text())
config["ICD"]["library_path"] = "./libMoltenVK.dylib"
(runtime / "MoltenVK_icd.json").write_text(json.dumps(config) + "\n")
PY
python3 -c 'import ctypes, sys; ctypes.CDLL(sys.argv[1])' "$runtime/libmpv.dylib"
