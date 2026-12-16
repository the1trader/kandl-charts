#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "Starting MetaTrader 5..."
open -a "/Applications/MetaTrader 5.app" || true

echo "Building web UI if dist is missing..."
if [ ! -f "$ROOT/apps/web/dist/index.html" ]; then
  npm --prefix "$ROOT/apps/web" run build
fi

echo "Starting Kandl Hub on http://localhost:3000 ..."
exec npm --prefix "$ROOT/apps/hub" run start
