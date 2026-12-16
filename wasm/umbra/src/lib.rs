//! Browser bindings for umbra. Everything here calls the library at the pinned commit; the
//! only code of my own is the text formatting copied from `src/bin/umbra.rs` (the binary's
//! helpers are private) so the page can print what `umbra list` and `umbra where` print.
//! Results cross into JavaScript as JSON strings.

use serde::Serialize;
use serde_json::json;
use umbra::besselian::FitOptions;
use umbra::ephemeris::Ephemeris;
use umbra::geo::Observer;
use umbra::local::{Circumstances, Event, LocalKind, circumstances, obscuration, project};
use umbra::path::{EclipseKind, Greatest, LatLon, path};
use umbra::render::{MagnitudeGrid, contour_segments, magnitude_grid};
use umbra::search::{Found, eclipse_near, eclipses_between};
use umbra::spk::Spk;
use umbra::time::{DeltaT, Ut};
use wasm_bindgen::prelude::*;

fn js(e: umbra::Error) -> JsError {
    JsError::new(&e.to_string())
}

fn to_json(v: &impl Serialize) -> Result<String, JsError> {
    serde_json::to_string(v).map_err(|e| JsError::new(&e.to_string()))
}

/// An ephemeris loaded from the bytes of a JPL SPK file, plus the eclipse picked last.
#[wasm_bindgen]
pub struct Sky {
    eph: Ephemeris,
    picked: Option<Found>,
}

#[wasm_bindgen]
impl Sky {
    #[wasm_bindgen(constructor)]
    pub fn new(spk_bytes: &[u8]) -> Result<Sky, JsError> {
        let eph = Ephemeris::new(Spk::from_bytes(spk_bytes).map_err(js)?).map_err(js)?;
        Ok(Sky { eph, picked: None })
    }

    /// `umbra list --from <from> --to <to>`: each eclipse's greatest-eclipse summary and the
    /// line the CLI prints for it.
    pub fn list(&self, from: &str, to: &str) -> Result<String, JsError> {
        let found = eclipses_between(
            &self.eph,
            Ut::parse(from).map_err(js)?,
            Ut::parse(to).map_err(js)?,
            DeltaT::Model,
        )
        .map_err(js)?;
        let rows: Vec<_> = found
            .iter()
            .map(|f| json!({ "greatest": f.greatest, "line": summary(&f.greatest) }))
            .collect();
        to_json(&rows)
    }

    /// Fits the eclipse within two days of `date` (YYYY-MM-DD) the way the CLI's `where`,
    /// `path` and `map` commands do, and keeps it for the calls below.
    pub fn pick(&mut self, date: &str) -> Result<String, JsError> {
        let day = Ut::parse(date).map_err(js)?;
        let found = eclipse_near(&self.eph, Ut(day.0 + 0.5), DeltaT::Model, FitOptions::default()).map_err(js)?;
        let out = json!({
            "greatest": found.greatest,
            "line": summary(&found.greatest),
            "span_hours": found.besselian.span_hours,
            "max_residual": found.besselian.max_residual,
        });
        self.picked = Some(found);
        to_json(&out)
    }

    /// The path table at 2-minute steps, as `umbra map` draws it: central line and limits as
    /// [lat, lon] pairs, null where a limit is off the sunlit Earth. Empty for a partial
    /// eclipse.
    pub fn path(&self) -> Result<String, JsError> {
        let f = self.picked()?;
        let rows = path(&f.besselian, 2.0).map_err(js)?;
        let pair = |p: LatLon| [p.lat, p.lon];
        let out: Vec<_> = rows
            .iter()
            .map(|r| {
                json!({
                    "ut": r.ut,
                    "central": pair(r.central),
                    "north": r.north.map(pair),
                    "south": r.south.map(pair),
                })
            })
            .collect();
        to_json(&out)
    }

    /// What `umbra map --grid <step>` draws besides the path: the contours of the deepest
    /// eclipse visible with the Sun up, at magnitudes 0.2, 0.4, 0.6 and 0.8, as
    /// [lon, lat, lon, lat] segments, and the map window holding every cell where any of the
    /// eclipse is visible, as [lon_min, lon_max, lat_min, lat_max].
    pub fn zone(&self, step: f64) -> Result<String, JsError> {
        let g = magnitude_grid(&self.picked()?.besselian, step).map_err(js)?;
        let round = |v: f64| (v * 100.0).round() / 100.0;
        let levels: Vec<_> = [0.2, 0.4, 0.6, 0.8]
            .iter()
            .map(|&level| {
                let segments: Vec<[f64; 4]> = contour_segments(&g, level)
                    .iter()
                    .map(|[a, b]| [round(a[0]), round(a[1]), round(b[0]), round(b[1])])
                    .collect();
                json!({ "level": level, "segments": segments })
            })
            .collect();
        to_json(&json!({ "window": bounds(&g), "levels": levels }))
    }

    /// `umbra where <date> --lat <lat> --lon <lon>` for the picked eclipse: the circumstances
    /// (null if the place sees none of it), the hours of each contact on the elements' own
    /// clock for `disc`, and the transcript the CLI prints.
    #[wasm_bindgen(js_name = "where")]
    pub fn where_(&self, lat: f64, lon: f64) -> Result<String, JsError> {
        let f = self.picked()?;
        let obs = Observer::new(lat, lon, 0.0).map_err(js)?;
        let local = circumstances(&f.besselian, &obs).map_err(js)?;
        let mut text = vec![summary(&f.greatest)];
        let hours = local.as_ref().map(|l| {
            let h = |e: Option<Event>| e.map(|e| f.besselian.hours_from_ut(e.ut));
            json!({ "c1": h(l.c1), "c2": h(l.c2), "max": h(Some(l.max)), "c3": h(l.c3), "c4": h(l.c4) })
        });
        match &local {
            None => text.push(format!(
                "Not eclipsed at {}.",
                place(LatLon {
                    lat: obs.lat_deg,
                    lon: obs.lon_deg
                })
            )),
            Some(l) => text.extend(local_lines(l)),
        }
        to_json(&json!({ "local": local, "hours": hours, "text": text.join("\n") }))
    }

    /// The Sun and Moon as seen from one place, `t` hours from the elements' reference time:
    /// [Moon offset east, Moon offset north, Sun radius, Moon radius] in the fundamental plane's
    /// units, then the Sun's altitude in degrees and the share of its area hidden. This is what
    /// `scripts/readme_images.py` draws its row of Suns from.
    pub fn disc(&self, lat: f64, lon: f64, t: f64) -> Result<Vec<f64>, JsError> {
        let f = self.picked()?;
        let obs = Observer::new(lat, lon, 0.0).map_err(js)?;
        let p = project(&f.besselian.at(t), &obs);
        let (sun, moon) = ((p.l1 + p.l2) / 2.0, (p.l1 - p.l2) / 2.0);
        Ok(vec![
            p.u,
            p.v,
            sun,
            moon,
            p.sin_alt.clamp(-1.0, 1.0).asin().to_degrees(),
            obscuration(moon / sun, p.delta() / sun),
        ])
    }

    /// The UT of `t` hours from the elements' reference time, as the CLI prints it.
    pub fn clock(&self, t: f64) -> Result<String, JsError> {
        Ok(clock(self.picked()?.besselian.ut(t)))
    }
}

impl Sky {
    fn picked(&self) -> Result<&Found, JsError> {
        self.picked.as_ref().ok_or_else(|| JsError::new("pick an eclipse first"))
    }
}

// Copied from src/render.rs at the pinned commit, where it is private: the smallest longitude
// window and latitude band holding every cell with a visible eclipse, padded. Longitudes come
// from cells below 75 degrees latitude, and the window is the complement of the widest empty gap,
// so it may run past 180 degrees.
fn bounds(g: &MagnitudeGrid) -> (f64, f64, f64, f64) {
    let mut lons = Vec::new();
    let (mut lat_a, mut lat_b) = (f64::MAX, f64::MIN);
    for j in 0..g.ny {
        let lat = g.lat0 + j as f64 * g.step;
        for i in 0..g.nx {
            if g.get(i, j) > 0.0 {
                lat_a = lat_a.min(lat);
                lat_b = lat_b.max(lat);
                if lat.abs() < 75.0 {
                    lons.push(g.lon0 + i as f64 * g.step);
                }
            }
        }
    }
    if lons.is_empty() {
        return (-180.0, 180.0, -60.0, 75.0);
    }
    lons.sort_by(f64::total_cmp);
    lons.dedup();
    let mut gap = (lons[0] + 360.0 - lons[lons.len() - 1], lons[lons.len() - 1]);
    for w in lons.windows(2) {
        if w[1] - w[0] > gap.0 {
            gap = (w[1] - w[0], w[0]);
        }
    }
    let start = gap.1 + gap.0;
    let span = 360.0 - gap.0;
    let pad = 6.0;
    let (lon_a, width) = if span + 2.0 * pad > 330.0 {
        (-180.0, 360.0)
    } else {
        (start - pad, span + 2.0 * pad)
    };
    let lon_a = (lon_a + 180.0).rem_euclid(360.0) - 180.0;
    (lon_a, lon_a + width, (lat_a - pad).max(-85.0), (lat_b + pad).min(85.0))
}

// The rest is copied from src/bin/umbra.rs at the pinned commit, with `out!` turned into
// returned strings.

fn kind_word(k: EclipseKind) -> &'static str {
    match k {
        EclipseKind::Partial => "partial",
        EclipseKind::Total => "total",
        EclipseKind::Annular => "annular",
        EclipseKind::Hybrid => "hybrid",
    }
}

fn dm(v: f64, pos: char, neg: char) -> String {
    let h = if v < 0.0 { neg } else { pos };
    let tenths = (v.abs() * 600.0).round() as i64;
    format!("{:>3}°{:02}.{}′{h}", tenths / 600, tenths % 600 / 10, tenths % 10)
}

fn place(p: LatLon) -> String {
    format!("{} {}", dm(p.lat, 'N', 'S'), dm(p.lon, 'E', 'W'))
}

fn duration(s: f64) -> String {
    let tenths = (s * 10.0).round() as i64;
    format!("{}m{:02}.{}s", tenths / 600, tenths % 600 / 10, tenths % 10)
}

fn clock(u: Ut) -> String {
    u.to_string()[11..].to_string()
}

fn summary(g: &Greatest) -> String {
    let mut line = format!(
        "{}  {:<8} γ {:+.4}  mag {:.4}",
        g.ut,
        kind_word(g.kind),
        g.gamma,
        g.magnitude
    );
    if let Some(p) = g.place {
        line.push_str(&format!("  at {}", place(p)));
    }
    if let Some(d) = g.duration_s {
        line.push_str(&format!("  {}", duration(d)));
    }
    if let Some(w) = g.width_km {
        line.push_str(&format!("  {w:.0} km wide"));
    }
    line
}

fn local_lines(l: &Circumstances) -> Vec<String> {
    let kind = match l.kind {
        LocalKind::Partial => "partial",
        LocalKind::Total => "total",
        LocalKind::Annular => "annular",
    };
    let mut lines = vec![format!(
        "At {}: {kind} eclipse, magnitude {:.3}, {:.1}% of the Sun covered",
        place(LatLon {
            lat: l.observer.lat_deg,
            lon: l.observer.lon_deg
        }),
        l.magnitude,
        l.obscuration * 100.0
    )];
    let phase = if l.kind == LocalKind::Annular {
        "annularity"
    } else {
        "totality"
    };
    let mut ev = |name: &str, e: Option<Event>| {
        if let Some(e) = e {
            let below = if e.sun_altitude_deg < 0.0 {
                "  (Sun below horizon)"
            } else {
                ""
            };
            lines.push(format!(
                "  {name:<24}{} UT   Sun alt {:>5.1}°  az {:>5.1}°{below}",
                clock(e.ut),
                e.sun_altitude_deg,
                e.sun_azimuth_deg
            ));
        }
    };
    ev("partial begins (C1)", l.c1);
    ev(&format!("{phase} begins (C2)"), l.c2);
    ev("maximum", Some(l.max));
    ev(&format!("{phase} ends (C3)"), l.c3);
    ev("partial ends (C4)", l.c4);
    if let Some(d) = l.central_duration_s {
        lines.push(format!("  {phase} lasts {}", duration(d)));
    }
    lines
}
