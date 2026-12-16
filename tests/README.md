# Tests

Each page claims its numbers are the command line's. These tests hold the wasm wrappers to that:
`scripts/test-wasm.sh` builds every crate with `wasm-bindgen --target nodejs` into a temporary
directory and runs `tests/<crate>.mjs` with plain Node (no packages), which calls the wrapper
the way the page's worker does and compares the answer with what the native binary printed.
CI runs it after the wasm build. All five take about 12 s.

The fixtures in `fixtures/` are native output, not copied numbers. `tests/make-fixtures.sh SRC
CARTA` rebuilds them: it checks that each checkout in `SRC` is at the commit pinned in
`wasm/<crate>/Cargo.toml`, builds it with `cargo build --release --locked` into `/tmp`, and runs
the commands written on the `$` lines of each fixture. The top lines of each fixture name the
commit. `CARTA` is CARTA's GTFS feed (gocarta/gtfs at 06d176e, `gtfs_current.zip` unzipped).

What is not compared: timings, the thread count `fine explore` prints, and the error percentages
`caustics design` prints, which the wrapper does not return.
