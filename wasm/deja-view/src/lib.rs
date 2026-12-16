//! Deja View's two-photo comparison for the browser. The photos are decoded and analysed with
//! the library's own code, compared with `scan::compare` (what `dejaview compare` runs), and
//! everything the page draws comes back as JSON in the order the photos were given.

use std::io::Cursor;

use dejaview::features::Features;
use dejaview::gray::Gray;
use dejaview::report;
use dejaview::scan::{self, Kind, Pair, Photo, ScanOptions};
use dejaview::verify::{self, Point};
use image::{DynamicImage, ImageDecoder, ImageReader, RgbaImage};
use serde::Serialize;
use wasm_bindgen::prelude::*;

/// Photos longer than this are shrunk first, so that a 12 megapixel phone photo does not need
/// several hundred megabytes of wasm memory. The library finds corners at 800 px and checks
/// pixels at 256 px, so this only changes the input to the whole-frame hashes, and only a little.
const LARGEST_SIDE: u32 = 2400;

/// A photo after `scan::analyze`: its hashes and corners.
#[wasm_bindgen]
pub struct Analysed {
    photo: Photo,
    original: (u32, u32),
}

#[wasm_bindgen]
impl Analysed {
    /// Width the library worked at; every coordinate in [`compare`]'s output is in these pixels.
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> usize {
        self.photo.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> usize {
        self.photo.height
    }

    /// Width as decoded, before [`LARGEST_SIDE`] applied.
    #[wasm_bindgen(getter, js_name = originalWidth)]
    pub fn original_width(&self) -> u32 {
        self.original.0
    }

    #[wasm_bindgen(getter, js_name = originalHeight)]
    pub fn original_height(&self) -> u32 {
        self.original.1
    }

    #[wasm_bindgen(getter)]
    pub fn corners(&self) -> usize {
        self.photo.features.keypoints.len()
    }
}

/// Decodes a JPEG or PNG file the way `gray::load_image` does (EXIF orientation applied) and
/// analyses it.
#[wasm_bindgen(js_name = analyseFile)]
pub fn analyse_file(bytes: &[u8]) -> Result<Analysed, JsError> {
    let mut decoder = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()?
        .into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut img = DynamicImage::from_decoder(decoder)?;
    img.apply_orientation(orientation);
    Ok(analyse(img))
}

/// Analyses pixels the browser decoded, for formats the library cannot read (HEIC, WebP).
#[wasm_bindgen(js_name = analyseRgba)]
pub fn analyse_rgba(rgba: Vec<u8>, width: u32, height: u32) -> Result<Analysed, JsError> {
    let img = RgbaImage::from_raw(width, height, rgba)
        .ok_or_else(|| JsError::new(&format!("{} bytes is not a {width} by {height} image", 4 * width * height)))?;
    Ok(analyse(DynamicImage::ImageRgba8(img)))
}

fn analyse(img: DynamicImage) -> Analysed {
    let original = (img.width(), img.height());
    let img = if original.0.max(original.1) > LARGEST_SIDE {
        img.thumbnail(LARGEST_SIDE, LARGEST_SIDE)
    } else {
        img
    };
    Analysed {
        photo: scan::analyze(&Gray::from_image(&img), &ScanOptions::default()),
        original,
    }
}

/// A match as `[x1, y1, x2, y2]`: a pixel centre in the first photo and its twin in the second.
type Line = [f64; 4];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Comparison {
    /// What `scan::compare` decided.
    found: bool,
    /// `report::sentence`, or the CLI's own line when nothing was found.
    sentence: String,
    kind: Option<String>,
    /// False when only the whole-frame hashes backed the pair.
    by_corners: bool,
    mirrored: bool,
    /// Share of textured tiles whose pixels agree.
    agreement: Option<f64>,
    corner_share: Option<f64>,
    /// True when RANSAC found a move but the pixel check turned it down; the geometry below is
    /// then that rejected move's.
    rejected: bool,
    /// Every match that passed the ratio test, as RANSAC was offered them.
    candidates: Vec<Line>,
    /// The matches that fit the move.
    inliers: Vec<Line>,
    /// The shared part of each photo, in pixel-edge coordinates.
    region: [Vec<Point>; 2],
    /// Tiles where the pixels disagree, on each photo, in pixel-edge coordinates.
    differs: [Vec<[Point; 4]>; 2],
    hashes: Hashes,
    min_agreement: f64,
    strong_agreement: f64,
    min_corner_share: f64,
    min_inliers: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Hashes {
    phash: u32,
    phash_mirrored: u32,
    dhash: u32,
    /// Largest pHash distance the library counts as a whole-frame copy.
    radius: u32,
}

/// Compares two analysed photos with `scan::compare` and returns the result as JSON.
#[wasm_bindgen]
pub fn compare(first: &Analysed, second: &Analysed, first_name: &str, second_name: &str) -> Result<String, JsError> {
    let o = ScanOptions::default();
    let photos = [&first.photo, &second.photo];
    let (fa, fb) = (first.photo.fingerprint, second.photo.fingerprint);
    let hashes = Hashes {
        phash: fa.phash.distance(fb.phash),
        phash_mirrored: fa.phash_mirror.distance(fb.phash),
        dhash: fa.dhash.distance(fb.dhash),
        radius: o.hash_radius,
    };
    let mut out = Comparison {
        found: false,
        sentence: format!("{first_name} and {second_name} do not share a picture"),
        kind: None,
        by_corners: false,
        mirrored: false,
        agreement: None,
        corner_share: None,
        rejected: false,
        candidates: Vec::new(),
        inliers: Vec::new(),
        region: [Vec::new(), Vec::new()],
        differs: [Vec::new(), Vec::new()],
        hashes,
        min_agreement: o.min_agreement,
        strong_agreement: o.strong_agreement,
        min_corner_share: o.min_corner_share,
        min_inliers: o.verify.min_inliers,
    };
    if let Some(p) = scan::compare(photos[0], photos[1], (0, 1), &o) {
        let names = [first_name, second_name];
        out.found = true;
        out.sentence = report::sentence(&p, names[p.a], names[p.b]);
        out.kind = Some(format!("{:?}", p.kind));
        out.corner_share = p.by_corners().then_some(p.corner_share);
        draw_pair(&mut out, &p, photos, &o);
    } else if let Some(p) = corners_alone(photos[0], photos[1], &o) {
        out.rejected = true;
        out.corner_share = Some(p.corner_share);
        draw_pair(&mut out, &p, photos, &o);
    }
    if !out.by_corners {
        out.candidates = candidates(photos, false, &o);
    }
    Ok(serde_json::to_string(&out)?)
}

fn draw_pair(out: &mut Comparison, p: &Pair, photos: [&Photo; 2], o: &ScanOptions) {
    let (pa, pb) = (photos[p.a], photos[p.b]);
    let swap = p.a == 1;
    out.by_corners = p.by_corners();
    out.mirrored = p.mirrored;
    out.agreement = p.agreement;
    if p.by_corners() {
        out.candidates = candidates(photos, p.mirrored, o);
    }
    out.inliers = p
        .matches
        .iter()
        .map(|&(q, r)| if swap { (r, q) } else { (q, r) })
        .map(|(q, r)| [q.0, q.1, r.0, r.1])
        .collect();
    // draw.rs puts a tile of `a` on `b` through `to_b`, which works on pixel centres.
    let on_b = |quad: &[Point; 4]| {
        quad.map(|c| {
            let (x, y) = p.to_b((c.0 - 0.5, c.1 - 0.5), pa.width as f64);
            (x + 0.5, y + 0.5)
        })
    };
    out.region = [p.region_in_a(pa, pb), p.region_in_b(pa, pb)];
    out.differs = [p.differs.clone(), p.differs.iter().map(on_b).collect()];
    if swap {
        out.region.swap(0, 1);
        out.differs.swap(0, 1);
    }
}

/// Matches that pass the ratio test between the first photo (or its mirror image) and the
/// second, as `examples/stages.rs` draws them for the README's RANSAC picture.
fn candidates(photos: [&Photo; 2], mirrored: bool, o: &ScanOptions) -> Vec<Line> {
    let [a, b] = photos;
    let fa = if mirrored { &a.mirrored } else { &a.features };
    verify::match_descriptors(fa, &b.features, o.verify.max_distance, o.verify.ratio)
        .iter()
        .map(|m| {
            let (ka, kb) = (fa.keypoints[m.a], b.features.keypoints[m.b]);
            let x = f64::from(ka.x);
            let x = if mirrored { a.width as f64 - 1.0 - x } else { x };
            [x, f64::from(ka.y), f64::from(kb.x), f64::from(kb.y)]
        })
        .collect()
}

/// What the corners say on their own when `scan::compare` says no: the same two RANSAC runs
/// (as it is and mirrored, the one with more inliers kept) and the same pixel check, as in the
/// private `compare_as` in scan.rs. `None` when RANSAC found no move at all.
fn corners_alone(a: &Photo, b: &Photo, o: &ScanOptions) -> Option<Pair> {
    let size_b = (b.width, b.height);
    let plain = verify::verify(&a.features, &b.features, size_b, &o.verify);
    let flipped = verify::verify(&a.mirrored, &b.features, size_b, &o.verify);
    let (found, mirrored) = match (plain, flipped) {
        (Some(p), Some(f)) if f.inliers.len() > p.inliers.len() => (f, true),
        (Some(p), _) => (p, false),
        (None, Some(f)) => (f, true),
        (None, None) => return None,
    };
    let t = found.transform;
    let fa = if mirrored { &a.mirrored } else { &a.features };
    let matches = found
        .inliers
        .iter()
        .map(|m| {
            let (ka, kb) = (fa.keypoints[m.a], b.features.keypoints[m.b]);
            let x = f64::from(ka.x);
            let x = if mirrored { a.width as f64 - 1.0 - x } else { x };
            ((x, f64::from(ka.y)), (f64::from(kb.x), f64::from(kb.y)))
        })
        .collect();
    let (wa, ha) = (a.width as f64, a.height as f64);
    let (wb, hb) = (b.width as f64, b.height as f64);
    let in_b = verify::overlap_area(&t, (wa, ha), (wb, hb));
    let check = scan::agreement(a, b, mirrored, &t);
    Some(Pair {
        a: 0,
        b: 1,
        kind: Kind::Overlap,
        mirrored,
        transform: t,
        matches,
        share_a: in_b / (t.scale() * t.scale()) / (wa * ha),
        share_b: in_b / (wb * hb),
        agreement: check.share,
        differs: check.differs,
        corner_share: corner_share(a, b, fa, &t, found.inliers.len()),
    })
}

/// Copy of the private `corner_share` in scan.rs: matched corners as a share of the corners in
/// the shared region, on whichever photo has fewer there.
fn corner_share(a: &Photo, b: &Photo, fa: &Features, t: &verify::Similarity, matched: usize) -> f64 {
    let (wa, ha) = (a.width as f64, a.height as f64);
    let (wb, hb) = (b.width as f64, b.height as f64);
    let in_a = verify::clip_to_rect(&verify::footprint(&t.inverse(), (wb, hb)), wa, ha);
    let in_b = verify::clip_to_rect(&verify::footprint(t, (wa, ha)), wb, hb);
    let count = |poly: &[Point], f: &Features| {
        f.keypoints
            .iter()
            .filter(|k| inside(poly, (f64::from(k.x), f64::from(k.y))))
            .count()
    };
    let fewer = count(&in_a, fa).min(count(&in_b, &b.features));
    matched as f64 / fewer.max(1) as f64
}

/// Even-odd test, as in scan.rs.
fn inside(poly: &[Point], (x, y): Point) -> bool {
    let mut odd = false;
    for k in 0..poly.len() {
        let (p, q) = (poly[k], poly[(k + 1) % poly.len()]);
        if (p.1 > y) != (q.1 > y) && x < p.0 + (y - p.1) * (q.0 - p.0) / (q.1 - p.1) {
            odd = !odd;
        }
    }
    odd
}
