#!/usr/bin/env bash
# Builds each crate under wasm/ for Node and checks what it returns against the native command's
# output in tests/fixtures/ (see tests/README.md). Usage: scripts/test-wasm.sh [crate ...]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
crates=("$@")
if [ ${#crates[@]} -eq 0 ]; then
  for d in "$root"/wasm/*/; do crates+=("$(basename "$d")"); done
fi
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
for c in "${crates[@]}"; do
  dir="$root/wasm/$c"
  lib="$(sed -n 's/^name *= *"\(.*\)"/\1/p' "$dir/Cargo.toml" | head -1 | tr - _)"
  cargo build --manifest-path "$dir/Cargo.toml" --release --locked --target wasm32-unknown-unknown
  wasm-bindgen --target nodejs --out-dir "$out/$c" --out-name "$c" \
    "$dir/target/wasm32-unknown-unknown/release/$lib.wasm"
done
status=0
for c in "${crates[@]}"; do
  echo "== $c"
  start=$SECONDS
  WASM_NODE="$out" node "$root/tests/$c.mjs" || status=1
  echo "   $((SECONDS - start)) s"
done
exit $status
