//! The caustics library, wrapped for a Web Worker.
//!
//! [`Slab::solve`] does the slow part once (target density and optimal transport). Changing the
//! wall the slab is designed for only reruns `lens::design` on the same transport map, and
//! moving the screen only reruns the tracer, so the page can do both while you watch.
//! The steps are the same calls `caustics::design` and the `caustics design` command make.

use caustics::grid::Grid;
use caustics::image::srgb_to_linear;
use caustics::lens::{self, Lens, Setup};
use caustics::ot::{self, Transport};
use caustics::trace::{self, SUN_RADIUS};
use caustics::{DesignOptions, disc_blurred, metrics, stl, sun_radius_px, target_density};
use wasm_bindgen::prelude::*;

/// A picture turned into a slab: the transport map and the surface built from it.
#[wasm_bindgen]
pub struct Slab {
    target: Grid,
    transport: Transport,
    lens: Lens,
}

/// What the tracer recorded on the screen.
#[wasm_bindgen]
pub struct Screen {
    image: Vec<f64>,
    landed: f64,
    ssim: f64,
}

#[wasm_bindgen]
impl Screen {
    /// Light on the screen, row by row, 1 where it would be if it fell evenly.
    #[wasm_bindgen(getter)]
    pub fn image(&self) -> Vec<f64> {
        self.image.clone()
    }

    /// Share of the rays that landed inside the picture's square.
    #[wasm_bindgen(getter)]
    pub fn landed(&self) -> f64 {
        self.landed
    }

    /// SSIM of the traced light against the density the slab was designed for.
    #[wasm_bindgen(getter)]
    pub fn ssim(&self) -> f64 {
        self.ssim
    }
}

/// Linear brightness of a square RGBA picture, `side` pixels wide, resampled to `grid` cells.
/// The same reduction `caustics::image::read_png` makes: Rec. 709 weights on linear light,
/// transparent pixels black, and a grey pixel taken as its one channel, as for a grey PNG.
fn picture_from_rgba(rgba: &[u8], side: usize, grid: usize) -> Grid {
    let lin = |b: u8| srgb_to_linear(b as f64 / 255.0);
    let brightness = rgba
        .chunks_exact(4)
        .map(|p| {
            let luma = if p[0] == p[1] && p[1] == p[2] {
                lin(p[0])
            } else {
                0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2])
            };
            luma * p[3] as f64 / 255.0
        })
        .collect();
    Grid::from_vec(side, brightness).resampled(grid)
}

fn setup_for(throw_mm: f64) -> Setup {
    Setup {
        throw: throw_mm * 1e-3,
        ..Setup::default()
    }
}

#[wasm_bindgen]
impl Slab {
    /// Solves the transport for a square RGBA picture and designs the surface for a wall
    /// `throw_mm` from the back of a 100 mm slab, with the command line's default options.
    pub fn solve(rgba: &[u8], side: usize, grid: usize, throw_mm: f64) -> Result<Slab, JsError> {
        if rgba.len() != side * side * 4 {
            return Err(JsError::new("picture is not side by side RGBA"));
        }
        let picture = picture_from_rgba(rgba, side, grid);
        let options = DesignOptions::default();
        let target = target_density(&picture, &options);
        let even = Grid::from_fn(grid, |_, _| 1.0);
        let transport = ot::solve(&even, &target, &options.transport);
        let lens = lens::design(&transport.map_x, &transport.map_y, &setup_for(throw_mm));
        Ok(Slab {
            target,
            transport,
            lens,
        })
    }

    /// Rebuilds the surface for another wall distance from the same transport map.
    pub fn redesign(&mut self, throw_mm: f64) {
        self.lens = lens::design(
            &self.transport.map_x,
            &self.transport.map_y,
            &setup_for(throw_mm),
        );
    }

    /// Traces the surface onto a screen `screen_mm` from its back, from a point of light or from
    /// the Sun's disc, with `rays` by `rays` rays per cell (the command uses 6 for a point and
    /// 18 for the Sun).
    pub fn trace(&self, screen_mm: f64, sun: bool, rays: usize, seed: u64) -> Screen {
        let setup = &self.lens.setup;
        let n = self.target.n();
        let traced = trace::trace(
            &self.lens,
            &trace::Options {
                screen: screen_mm * 1e-3,
                screen_size: setup.image,
                resolution: n,
                rays,
                source_radius: if sun { SUN_RADIUS } else { 0.0 },
                seed,
                faceted: false,
            },
        );
        Screen {
            ssim: metrics::ssim(&traced.image, &self.target),
            landed: traced.landed,
            image: traced.image.data().to_vec(),
        }
    }

    /// SSIM of the target itself blurred by the Sun's disc at the design distance, the yardstick
    /// the command prints under its sunlight score.
    pub fn sun_limit_ssim(&self) -> f64 {
        let radius = sun_radius_px(&self.lens.setup, self.target.n());
        metrics::ssim(&disc_blurred(&self.target, radius), &self.target)
    }

    /// The density the surface was designed for, mean 1, row by row.
    #[wasm_bindgen(getter)]
    pub fn target(&self) -> Vec<f64> {
        self.target.data().to_vec()
    }

    /// Height of the front face above the back face at each cell centre, in millimetres.
    #[wasm_bindgen(getter)]
    pub fn heights_mm(&self) -> Vec<f64> {
        self.lens.heights.data().iter().map(|h| h * 1e3).collect()
    }

    /// Steepest tilt of the front face, in degrees.
    #[wasm_bindgen(getter)]
    pub fn steepest_deg(&self) -> f64 {
        self.lens.max_slope().atan().to_degrees()
    }

    /// Ascent steps the transport solver took.
    #[wasm_bindgen(getter)]
    pub fn steps(&self) -> usize {
        self.transport.steps.len()
    }

    /// Share of the light the transport map still puts in the wrong place.
    #[wasm_bindgen(getter)]
    pub fn misplaced(&self) -> f64 {
        self.transport.misplaced
    }

    /// Share of the slope field that is not the gradient of any surface.
    #[wasm_bindgen(getter)]
    pub fn curl(&self) -> f64 {
        self.lens.curl
    }

    /// The slab as binary STL in millimetres, from `caustics::stl`.
    pub fn stl(&self) -> Result<Vec<u8>, JsError> {
        let mut bytes = Vec::new();
        stl::mesh(&self.lens).write_stl(&mut bytes, "lens")?;
        Ok(bytes)
    }
}
