#!/usr/bin/env bash
# GitHub Pages serves files, not routes. Copy index.html to <route>/index.html for each
# demo so a link like /try/umbra loads with a 200, and to 404.html for anything else.
set -euo pipefail
out="${1:-web/dist/web/browser}"
for r in umbra everything-is-fine missed-it caustics deja-view; do
  mkdir -p "$out/$r"
  cp "$out/index.html" "$out/$r/index.html"
done
cp "$out/index.html" "$out/404.html"
