#!/bin/sh
# Attach the sentinel with zero code changes, the way you would in a
# Dockerfile, a systemd unit or a Kubernetes manifest.
set -e
cd "$(dirname "$0")/../.."

if [ ! -f dist/register.js ]; then
  echo "Build first: npm run build" >&2
  exit 1
fi

PROOFBOOK_SENTINEL_HOSTS=127.0.0.1:8123 \
PROOFBOOK_SENTINEL_SERVICE=zero-code-example \
NODE_OPTIONS="--import $(pwd)/dist/register.js" \
node examples/01-zero-code/app.mjs
