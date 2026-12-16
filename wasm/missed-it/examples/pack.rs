//! Builds `web/public/missed-it/carta.bin.gz` from CARTA's GTFS feed (public domain), unzipped
//! from `gtfs_current.zip` of https://github.com/gocarta/gtfs at commit
//! 06d176e222f33ee6a1d1449465f742323cc91afa (feed version S1000125), as the missed-it README does:
//!
//! ```text
//! cargo run --release --example pack -- ~/data/carta ../../web/public/missed-it/carta.bin
//! gzip -9nf ../../web/public/missed-it/carta.bin
//! ```
//!
//! The file is a little-endian `u32` length, the feed as `missed_it::gtfs::Feed::load` reads it
//! (packed by `src/pack.rs`), then the route shapes from `shapes.txt` for the map. The shapes
//! are only drawn, never routed on, so they are thinned to points at least 12 m off the line
//! between their neighbours.

#[path = "../src/pack.rs"]
mod pack;

use std::collections::BTreeMap;
use std::path::Path;

use missed_it::gtfs::Feed;
use missed_it::timetable::metres;

type Fallible<T> = Result<T, Box<dyn std::error::Error>>;

const THIN_METRES: f64 = 12.0;

fn main() -> Fallible<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [dir, out] = args.as_slice() else {
        return Err("usage: pack FEED_DIR OUT_FILE".into());
    };
    let dir = Path::new(dir);
    let feed = Feed::load(dir)?;
    let packed = pack::write_feed(&feed);
    check_round_trip(&feed, &pack::read_feed(&packed).map_err(|e| e.0)?);

    let shapes = read_shapes(dir)?;
    let mut w = pack::Writer::default();
    w.uint(shapes.len() as u64);
    let (mut x0, mut y0) = (0i64, 0i64);
    let mut points = 0;
    for line in shapes.values() {
        let kept = thin(line);
        points += kept.len();
        w.uint(kept.len() as u64);
        for &(lat, lon) in &kept {
            let (x, y) = ((lon * 1e5).round() as i64, (lat * 1e5).round() as i64);
            w.int(x - x0);
            w.int(y - y0);
            (x0, y0) = (x, y);
        }
    }

    let mut file = (packed.len() as u32).to_le_bytes().to_vec();
    file.extend_from_slice(&packed);
    file.extend_from_slice(&w.bytes);
    std::fs::write(out, &file)?;
    eprintln!(
        "feed {} bytes ({} stops, {} trips, {} stop times); {} shapes thinned to {points} points, {} bytes",
        packed.len(),
        feed.stops.len(),
        feed.trips.len(),
        feed.stop_times.len(),
        shapes.len(),
        w.bytes.len()
    );
    Ok(())
}

fn check_round_trip(a: &Feed, b: &Feed) {
    assert_eq!((&a.timezone, &a.version), (&b.timezone, &b.version));
    assert_eq!(a.stop_times, b.stop_times);
    assert_eq!(a.stops.len(), b.stops.len());
    for (x, y) in a.stops.iter().zip(&b.stops) {
        assert_eq!(
            (&x.id, &x.code, &x.name, x.lat, x.lon),
            (&y.id, &y.code, &y.name, y.lat, y.lon)
        );
    }
    for (x, y) in a.routes.iter().zip(&b.routes) {
        assert_eq!(
            (&x.id, &x.short_name, &x.long_name),
            (&y.id, &y.short_name, &y.long_name)
        );
    }
    for (x, y) in a.services.iter().zip(&b.services) {
        assert_eq!(
            (&x.id, x.weekdays, x.range, &x.added, &x.removed),
            (&y.id, y.weekdays, y.range, &y.added, &y.removed)
        );
    }
    assert_eq!(a.trips.len(), b.trips.len());
    for (x, y) in a.trips.iter().zip(&b.trips) {
        assert_eq!(
            (x.route, x.service, &x.headsign, x.continues, &x.stop_times),
            (y.route, y.service, &y.headsign, y.continues, &y.stop_times)
        );
    }
}

/// The shapes that some trip uses, as (lat, lon) in sequence order.
fn read_shapes(dir: &Path) -> Fallible<BTreeMap<String, Vec<(f64, f64)>>> {
    let mut used = std::collections::HashSet::new();
    let mut trips = csv::Reader::from_path(dir.join("trips.txt"))?;
    let col = trips
        .headers()?
        .iter()
        .position(|h| h == "shape_id")
        .ok_or("trips.txt has no shape_id")?;
    for rec in trips.records() {
        used.insert(rec?[col].to_string());
    }
    let mut rows: BTreeMap<String, Vec<(u32, f64, f64)>> = BTreeMap::new();
    let mut shapes = csv::Reader::from_path(dir.join("shapes.txt"))?;
    let h = shapes.headers()?.clone();
    let at = |name: &str| {
        h.iter()
            .position(|x| x.trim_start_matches('\u{feff}') == name)
            .ok_or(format!("shapes.txt has no {name}"))
    };
    let (id, lat, lon, seq) = (
        at("shape_id")?,
        at("shape_pt_lat")?,
        at("shape_pt_lon")?,
        at("shape_pt_sequence")?,
    );
    for rec in shapes.records() {
        let rec = rec?;
        if used.contains(&rec[id]) {
            rows.entry(rec[id].to_string()).or_default().push((
                rec[seq].parse()?,
                rec[lat].parse()?,
                rec[lon].parse()?,
            ));
        }
    }
    Ok(rows
        .into_iter()
        .map(|(k, mut v)| {
            v.sort_by_key(|p| p.0);
            (k, v.into_iter().map(|p| (p.1, p.2)).collect())
        })
        .collect())
}

/// Douglas and Peucker's line simplification, with distances in metres.
fn thin(line: &[(f64, f64)]) -> Vec<(f64, f64)> {
    let mut keep = vec![false; line.len()];
    let mut todo = vec![(0, line.len() - 1)];
    keep[0] = true;
    keep[line.len() - 1] = true;
    while let Some((a, b)) = todo.pop() {
        let (mut far, mut at) = (0.0, a);
        for i in a + 1..b {
            let d = off_line(line[i], line[a], line[b]);
            if d > far {
                (far, at) = (d, i);
            }
        }
        if far > THIN_METRES {
            keep[at] = true;
            todo.push((a, at));
            todo.push((at, b));
        }
    }
    line.iter()
        .zip(keep)
        .filter(|p| p.1)
        .map(|p| *p.0)
        .collect()
}

/// Distance from `p` to the segment from `a` to `b`, on a local flat projection around `a`.
fn off_line(p: (f64, f64), a: (f64, f64), b: (f64, f64)) -> f64 {
    let k = a.0.to_radians().cos();
    let (bx, by) = ((b.1 - a.1) * k, b.0 - a.0);
    let (px, py) = ((p.1 - a.1) * k, p.0 - a.0);
    let len2 = bx * bx + by * by;
    let t = if len2 == 0.0 {
        0.0
    } else {
        ((px * bx + py * by) / len2).clamp(0.0, 1.0)
    };
    let (qx, qy) = (a.1 + t * bx / k, a.0 + t * by);
    metres(p.0, p.1, qy, qx)
}
