#!/usr/bin/env bash
set -euo pipefail

node scripts/fetch-playback-runtime.mjs
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
tar -xzf .local/mpv-archive/runtime.tar.gz -C "$scratch"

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
