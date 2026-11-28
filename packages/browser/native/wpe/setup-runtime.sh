#!/bin/sh
# Build the WPE runtime root the WPE adapter runs in, then the helper and a font cache.
#
#   packages/browser/native/wpe/setup-runtime.sh [runtime-root]
#
# Needs podman (rootless is fine) and bubblewrap on a Linux x86_64 or arm64 host.
# The result is about 1.2 GB under ~/.local/cueloop-wpe-runtime and is rebuildable.
set -eu
runtime_root="${1:-${CUELOOP_WPE_RUNTIME:-$HOME/.local/cueloop-wpe-runtime}}"
source_directory="$(cd "$(dirname "$0")" && pwd)"
image=localhost/cueloop-wpe-runtime

podman build -t "$image" -f "$source_directory/Containerfile" "$source_directory"
rm -rf "$runtime_root/rootfs.new"
mkdir -p "$runtime_root/rootfs.new"
container="$(podman create "$image")"
podman export "$container" | tar -x -C "$runtime_root/rootfs.new" 2>/dev/null || true
podman rm "$container" >/dev/null
rm -rf "$runtime_root/rootfs"
mv "$runtime_root/rootfs.new" "$runtime_root/rootfs"

"$source_directory/build-helper.sh" "$runtime_root"

# A font cache from the runtime's own fontconfig for the host fonts the adapter
# mounts; without it every new web process rescans every font (~400 ms here).
mkdir -p "$runtime_root/fontconfig-cache"
bwrap --ro-bind "$runtime_root/rootfs" / --ro-bind /usr/share/fonts /usr/share/fonts \
  --ro-bind /etc/fonts /etc/fonts --bind "$runtime_root/fontconfig-cache" /var/cache/fontconfig \
  --dev /dev --proc /proc --tmpfs /tmp --setenv HOME /tmp --unshare-all --die-with-parent \
  fc-cache -s

bwrap --ro-bind "$runtime_root/rootfs" / --unshare-all --die-with-parent \
  sh -c 'dpkg-query -W -f "WPE WebKit \${Version}\n" libwpewebkit-2.0-1'
