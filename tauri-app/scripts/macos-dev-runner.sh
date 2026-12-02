#!/bin/sh
# Cargo supplies: executable [application arguments...].
# exec preserves Cargo/Tauri's process lifecycle and Rust hot-reload termination.
set -eu
if [ "$#" -lt 1 ]; then
  echo 'Signed dev runner requires an executable' >&2
  exit 64
fi
: "${BOXPLAYER_DEV_NODE:?Missing signed dev Node runtime}"
: "${BOXPLAYER_DEV_SIGNER:?Missing signed dev signer}"
: "${BOXPLAYER_DEV_LAUNCHER:?Missing macOS dev launcher}"
executable=$1
shift
case "$executable" in
  /*) ;;
  *) executable="$PWD/$executable" ;;
esac
"$BOXPLAYER_DEV_NODE" "$BOXPLAYER_DEV_SIGNER" "$executable"
# AppKit names the unbundled Dock tile from the launch path. The symlink
# keeps the signed binary and its actual executable path in Cargo's output.
ln -sfn "$executable" "$BOXPLAYER_DEV_LAUNCHER"
exec "$BOXPLAYER_DEV_LAUNCHER" "$@"
