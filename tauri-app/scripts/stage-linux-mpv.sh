#!/usr/bin/env bash
set -euo pipefail

case "$(uname -m)" in
  x86_64)
    architecture=x86_64
    checksum=b47ff313ecd21c0f05dbb4fbd24094e4f70de28336eeda42d4672807424c8a88
    ;;
  aarch64)
    architecture=arm64
    checksum=6febebb080804bbf39f206c3705183b10f8b3d278c5d83ee82f34792516c38c3
    ;;
  *) echo 'Unsupported Linux playback architecture' >&2; exit 1 ;;
esac

release=v0.41.0-r20
asset="libmpv-${release#v}-linux-$architecture.tar.gz"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
curl --fail --silent --show-error --location --retry 3 \
  "https://github.com/FengZeng/mpv/releases/download/$release/$asset" -o "$scratch/$asset"
printf '%s  %s\n' "$checksum" "$scratch/$asset" | sha256sum --check
tar -xzf "$scratch/$asset" -C "$scratch"

source_lib="$scratch/lib"
test -s "$source_lib/libmpv.so.2"
test -s "$source_lib/libsoia_utils.so"
test -s "$source_lib/libbluray.so.2"
test -s "$source_lib/libudfread.so.0"
runtime=.local/runtime/linux
mkdir -p "$runtime"
# The pinned upstream release already sets its ELF runpaths to $ORIGIN.
# Materialize aliases so each packager receives ordinary files.
cp -L "$source_lib/"*.so* "$source_lib/config.data" "$runtime/"
