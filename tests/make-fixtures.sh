#!/usr/bin/env bash
# Writes tests/fixtures/ from the native command-line tools, built from checkouts of the five
# repos at the commits pinned in wasm/*/Cargo.toml. Each fixture starts with "# " lines naming
# the repo and commit, then each command as a "$ " line followed by what it printed.
#
# Usage: tests/make-fixtures.sh SRC CARTA
#   SRC    directory holding umbra/, everything-is-fine/, missed-it/, caustics/, deja-view/
#   CARTA  CARTA's GTFS feed, unzipped (gocarta/gtfs at 06d176e, gtfs_current.zip)
# Native builds go to $TARGET (default /tmp/try-native), not into the checkouts.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
src="$(cd "$1" && pwd)"
carta="$(cd "$2" && pwd)"
target="${TARGET:-/tmp/try-native}"
fx="$root/tests/fixtures"

declare -A bin=([umbra]=umbra [everything-is-fine]=fine [missed-it]=missed-it [caustics]=caustics [deja-view]=dejaview)
for repo in "${!bin[@]}"; do
  rev="$(sed -n 's/.*rev = "\([0-9a-f]*\)".*/\1/p' "$root/wasm/$repo/Cargo.toml")"
  head="$(git -C "$src/$repo" rev-parse HEAD)"
  if [ "$head" != "$rev" ]; then
    echo "$src/$repo is at $head, but wasm/$repo pins $rev" >&2
    exit 1
  fi
  cargo build --manifest-path "$src/$repo/Cargo.toml" --release --locked --target-dir "$target/$repo"
done

# header REPO: the provenance lines at the top of a fixture.
header() {
  echo "# not0aag/$1 at $(git -C "$src/$1" rev-parse HEAD), cargo build --release --locked"
}

# say REPO ARGS...: prints the command, then runs that repo's binary with ARGS in the current
# directory. Exit status 1 means "found nothing" or "found a failure" for these tools.
say() {
  local repo="$1"
  shift
  echo "\$ ${bin[$repo]} $*"
  "$target/$repo/release/${bin[$repo]}" "$@" || [ $? -eq 1 ]
}

mkdir -p "$fx"/{umbra,everything-is-fine,missed-it,caustics,deja-view}

cd "$src/umbra/tests/data"
eph=(--ephemeris de421-2017-2030.bsp)
{
  header umbra
  say umbra list --from 2017-01-02 --to 2031-01-01 "${eph[@]}"
} > "$fx/umbra/list.txt"
{
  header umbra
  say umbra where 2024-04-08 --lat 45.50 --lon -73.57 "${eph[@]}"
  say umbra where 2026-08-12 --lat 40.42 --lon -3.70 "${eph[@]}"
  say umbra where 2024-04-08 --lat -33.87 --lon 151.21 "${eph[@]}"
} > "$fx/umbra/where.txt"

cd "$fx/everything-is-fine"
{
  header everything-is-fine
  say everything-is-fine shrink --seed 54159 --bug forget-vote --chaos high --svg shrink-54159.svg
} > shrink-54159.txt
{
  header everything-is-fine
  say everything-is-fine explore --seeds 1000
  say everything-is-fine explore --seeds 1000 --bug stale-read --nodes 3 --chaos high
  say everything-is-fine explore --seeds 1000 --bug forget-vote --nodes 3 --chaos high
} > explore.txt
sed -i '/^wrote /d' shrink-54159.txt

cd "$(dirname "$carta")"
{
  header missed-it
  echo "# CARTA's GTFS feed from gocarta/gtfs at 06d176e, unzipped into $(basename "$carta")/"
  say missed-it plan "$(basename "$carta")" --date 2026-12-14 --from 814 --to 2225 --at 10:00
} > "$fx/missed-it/plan.txt"

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
cp "$root/web/public/caustics/saturn.png" "$out"
cd "$out"
{
  header caustics
  say caustics design saturn.png --grid 128 -o out
} > "$fx/caustics/saturn.txt"
sed -i '/^wrote /d' "$fx/caustics/saturn.txt"

cd "$root/web/public/deja-view"
{
  header deja-view
  say deja-view compare coffee-edited.png coffee.jpg
  say deja-view compare cameraman-crop.png cameraman.jpg
  say deja-view compare rocket-screenshot.jpg rocket.jpg
  say deja-view compare chelsea-caption.jpg chelsea.jpg
  say deja-view compare astronaut-caption.jpg cameraman-caption.jpg
} > "$fx/deja-view/compare.txt"
