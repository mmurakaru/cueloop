#!/bin/sh
# Build cueloop-wpe-helper inside the WPE runtime root (see README.md).
# Usage: build-helper.sh [runtime-root]   default: ~/.local/cueloop-wpe-runtime
set -eu
runtime_root="${1:-${CUELOOP_WPE_RUNTIME:-$HOME/.local/cueloop-wpe-runtime}}"
source_directory="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$runtime_root/bin"
bwrap --ro-bind "$runtime_root/rootfs" / --dev /dev --proc /proc --tmpfs /tmp \
  --ro-bind "$source_directory" /tmp/src --bind "$runtime_root/bin" /tmp/out \
  --unshare-all --die-with-parent \
  sh -c 'gcc -O2 -Wall -Wno-unused-parameter -o /tmp/out/cueloop-wpe-helper /tmp/src/cueloop-wpe-helper.c $(pkg-config --cflags --libs wpe-webkit-2.0 wpe-platform-2.0 json-glib-1.0 cairo libpng)'
echo "$runtime_root/bin/cueloop-wpe-helper"
