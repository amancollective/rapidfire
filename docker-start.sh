#!/bin/sh
# Starts Rapidfire in Docker. If the container starts as root (as on hosts that
# mount a disk owned by root), it hands the data folder to the "node" user and
# drops to that user, so Rapidfire itself never runs as root.
set -e
DATA="${RAPIDFIRE_DATA_DIR:-/data}"
mkdir -p "$DATA"
if [ "$(id -u)" = "0" ]; then
  chown -R node:node "$DATA"
  exec setpriv --reuid=node --regid=node --init-groups node server.mjs
fi
exec node server.mjs
