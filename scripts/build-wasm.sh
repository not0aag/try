#!/usr/bin/env bash
# Builds every crate under wasm/ for the browser and writes the JavaScript glue and the
# .wasm file to web/src/wasm/<crate>/. Usage: scripts/build-wasm.sh [crate ...]
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
crates=("$@")
if [ ${#crates[@]} -eq 0 ]; then
  for d in "$root"/wasm/*/; do crates+=("$(basename "$d")"); done
fi
for c in "${crates[@]}"; do
  dir="$root/wasm/$c"
  lib="$(sed -n 's/^name *= *"\(.*\)"/\1/p' "$dir/Cargo.toml" | head -1 | tr - _)"
  echo "== $c"
  cargo build --manifest-path "$dir/Cargo.toml" --release --locked --target wasm32-unknown-unknown
  out="$root/web/src/wasm/$c"
  rm -rf "$out"
  wasm-bindgen --target web --out-dir "$out" --out-name "$c" \
    "$dir/target/wasm32-unknown-unknown/release/$lib.wasm"
  ls -l "$out"/*.wasm | awk '{printf "   %s %.0f KiB\n", $NF, $5/1024}'
done
