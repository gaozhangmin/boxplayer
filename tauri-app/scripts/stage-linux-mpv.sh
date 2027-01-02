#!/usr/bin/env bash
# Resolve the target architecture's distribution build of upstream libmpv.
# Stage by SONAME, including the two libraries opened dynamically for disc images.
set -euo pipefail
runtime=.local/runtime/linux
mkdir -p "$runtime"
if [[ -n "$(ls -A "$runtime")" ]]; then
  echo "Runtime directory must be empty: $runtime" >&2
  exit 1
fi
libdir="/usr/lib/$(gcc -print-multiarch)"
roots=("$libdir"/{libmpv.so.2,libbluray.so.2,libudfread.so.0})
for lib in "${roots[@]}"; do
  cp -L "$lib" "$runtime/"
done
# Keep host glibc, loaders, desktop integration and GPU drivers on the host.
# ldd lists the entire transitive graph of the signed distribution packages.
for lib in "${roots[@]}"; do
  LC_ALL=C ldd "$lib"
done | awk '/=> not found/ {print > "/dev/stderr"; exit 1} /=> \// {print $1, $3}' | sort -u |
while read -r soname source; do
  case "$soname" in
    libc.so.*|libm.so.*|libmvec.so.*|libdl.so.*|libpthread.so.*|libresolv.so.*|librt.so.*|libutil.so.*|libanl.so.*|libnss_*.so.*|libstdc++.so.*|libgcc_s.so.*) continue ;;
    # Optional X extension missing on clean desktops, required by libmpv.
    libXpresent.so.*) ;;
    libGL*.so.*|libEGL*.so.*|libvulkan.so.*|libdrm*.so.*|libgbm.so.*|libwayland-*.so.*|libX*.so.*|libxcb*.so.*|libpulse*.so.*|libasound.so.*|libglib-*.so.*|libgobject-*.so.*|libgio-*.so.*) continue ;;
  esac
  cp -L "$source" "$runtime/$soname"
done
for lib in "$runtime"/*.so*; do
  patchelf --set-rpath '$ORIGIN' "$lib"
done
dpkg-query -W libmpv2 libbluray2 libudfread0
