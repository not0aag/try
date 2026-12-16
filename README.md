# try

Five of my projects running in the browser, so you can play with them without installing
Rust: <https://not0aag.github.io/try/>

| Page | What you can do | Project |
| --- | --- | --- |
| [umbra](https://not0aag.github.io/try/umbra) | pick an eclipse from 2017 to 2030, tap a place, get its contact times and a drawing of the Sun | [not0aag/umbra](https://github.com/not0aag/umbra) |
| [everything-is-fine](https://not0aag.github.io/try/everything-is-fine) | switch on a planted bug in a Raft cluster, replay a seed, watch the checker and the shrinker | [not0aag/everything-is-fine](https://github.com/not0aag/everything-is-fine) |
| [missed-it](https://not0aag.github.io/try/missed-it) | plan a Chattanooga bus trip and ride it 2,000 times through late buses | [not0aag/missed-it](https://github.com/not0aag/missed-it) |
| [caustics](https://not0aag.github.io/try/caustics) | draw a picture, get the acrylic surface that focuses light into it, trace the result | [not0aag/caustics](https://github.com/not0aag/caustics) |
| [deja-view](https://not0aag.github.io/try/deja-view) | give it two photos and see whether one is a crop or edited copy of the other | [not0aag/deja-view](https://github.com/not0aag/deja-view) |

All five are Rust libraries, so each page runs the real thing: the library at a pinned commit,
compiled to WebAssembly and called from a Web Worker. Each wrapper in `wasm/` is a thin layer
that turns bytes and numbers from JavaScript into the library's own types and back. The answers
match the command-line tools exactly; for example umbra's page prints the same contact times
for Montreal on 8 April 2024 as the `umbra where` transcript in its README, to the tenth of a
second.

Two things are prepared ahead of time, and the pages say so:

- missed-it's library reads a GTFS directory from disk, which a browser can't do. The feed is
  read once by the library's own loader and packed to 45 kB by
  [`wasm/missed-it/examples/pack.rs`](wasm/missed-it/examples/pack.rs), which also checks the
  packed copy reads back field for field.
- deja-view's sample copies (crops, captions, a screenshot) were made by that repo's benchmark.
  Your own photos are read in the tab and never uploaded.

Small differences: a few floating-point results drift in the last digits because wasm's `exp`
and `pow` are not glibc's. It shows in caustics at grid sizes other than 128, where the solver
can stop a few iterations earlier or later; the SSIM moves in the third decimal.

## Building it

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.108 --locked
scripts/build-wasm.sh            # every crate in wasm/, or name some
scripts/test-wasm.sh             # each crate's answers against the native command's
cd web && npm ci && npx ng serve
```

`tests/` holds what the native tools printed at the pinned commits, and `scripts/test-wasm.sh`
checks the wasm builds against it in Node; [tests/README.md](tests/README.md) says how the
fixtures were made.

`scripts/build-wasm.sh` writes the JavaScript glue and the `.wasm` file for each crate to
`web/src/wasm/<name>/`, and the Angular build copies the `.wasm` files to `wasm/`. The site is
Angular 22 without zone.js and without a component library. GitHub Pages has no routing, so
`scripts/route-pages.sh` copies `index.html` into a folder per page.

## Data

- umbra: JPL's DE421 ephemeris, cut to 2017 to 2030 by `umbra trim` (1 MB), and the Natural
  Earth 1:110m land outline. Both public domain.
- missed-it: CARTA's GTFS feed from [gocarta/gtfs](https://github.com/gocarta/gtfs) at
  06d176e, published as public domain.
- deja-view: sample photos from that repo's `data/photos`, CC0 or public domain (see its
  `SOURCES.md`).

## Licence

MIT or Apache 2.0, like the projects. The Galmuri7 pixel font in `web/public/fonts` is under the
SIL Open Font Licence (`OFL.txt` beside it).
