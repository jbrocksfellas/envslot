#!/bin/sh
set -e
if [ "$(id -u)" = 0 ]; then
  dir="${ENVSLOT_DATA_DIR:-/data}"
  mkdir -p "$dir"
  su-exec bun test -w "$dir" || chown -R bun:bun "$dir"
  exec su-exec bun "$@"
fi
exec "$@"
