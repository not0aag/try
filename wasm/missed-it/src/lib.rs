//! Browser bindings for missed-it. Routing, the delay model, the simulated rides and the text
//! report are the library's own code at the pinned commit. The feed arrives packed (see
//! `pack.rs`) because `Feed::load` reads from a directory. Results cross into JavaScript as
//! JSON strings.

pub mod pack;

use missed_it::csa::{Itinerary, Leg, NEVER, Query};
use missed_it::date::{Date, hhmm};
use missed_it::delay::DelayModel;
use missed_it::gtfs::Feed;
use missed_it::report::{self, change_slack, clock, minutes, pct};
use missed_it::sim::{self, Day, Scored, Settings, percentile};
use missed_it::timetable::{Footpaths, Timetable, Walking};
use serde::Serialize;
use serde_json::json;
use wasm_bindgen::prelude::*;

/// The CLI's default `--buffers 0,1,2,3,5,7,10`, in seconds.
const BUFFERS: [i32; 7] = [0, 60, 120, 180, 300, 420, 600];

fn to_json(v: &impl Serialize) -> Result<String, JsError> {
    serde_json::to_string(v).map_err(|e| JsError::new(&e.to_string()))
}

/// The last plan comparison, kept so the slow hindsight rider can run as a second step.
struct Compared {
    query: Query,
    settings: Settings,
    scored: Vec<Scored>,
}

/// A feed with its footpaths, and the timetable of the day asked for last.
#[wasm_bindgen]
pub struct Network {
    feed: Feed,
    walks: Footpaths,
    timetable: Option<Timetable>,
    compared: Option<Compared>,
}

#[wasm_bindgen]
impl Network {
    #[wasm_bindgen(constructor)]
    pub fn new(packed: &[u8]) -> Result<Network, JsError> {
        let feed = pack::read_feed(packed).map_err(|e| JsError::new(e.0))?;
        let walks = Footpaths::near(&feed, Walking::default());
        Ok(Network {
            feed,
            walks,
            timetable: None,
            compared: None,
        })
    }

    /// Every stop as `[id, code, name, lat, lon]`, plus the feed version and the first and last
    /// day any service runs.
    pub fn stops(&self) -> Result<String, JsError> {
        let stops: Vec<_> = self
            .feed
            .stops
            .iter()
            .map(|s| json!([s.id, s.code, s.name, s.lat, s.lon]))
            .collect();
        let ranges = self.feed.services.iter().filter_map(|s| s.range);
        let first = ranges.clone().map(|r| r.0).min();
        let last = ranges.map(|r| r.1).max();
        to_json(&json!({
            "version": self.feed.version,
            "first": first.map(|d| d.to_string()),
            "last": last.map(|d| d.to_string()),
            "stops": stops,
        }))
    }

    /// `missed-it plan FEED --date DATE --from FROM --to TO --at AT --samples SAMPLES
    /// --scale SCALE --no-hindsight`, with stops given by index. Returns the plans with their
    /// legs, per-run arrivals and the CLI's text.
    pub fn plan(
        &mut self,
        date: &str,
        from: u32,
        to: u32,
        at: i32,
        samples: u32,
        scale: f64,
    ) -> Result<String, JsError> {
        let n = self.feed.stops.len() as u32;
        if from >= n || to >= n {
            return Err(JsError::new("no such stop"));
        }
        let date = Date::parse(date)
            .ok_or_else(|| JsError::new(&format!("{date:?} is not a date like 2026-12-14")))?;
        if self.timetable.as_ref().is_none_or(|t| t.date != date) {
            self.timetable = Some(Timetable::new(&self.feed, date, self.walks.clone()));
        }
        let Some(tt) = self.timetable.as_ref() else {
            return Err(JsError::new("no timetable"));
        };
        if tt.conns.iter().all(|c| !(0..86_400).contains(&c.dep)) {
            return Err(JsError::new(&format!("no buses run on {date}")));
        }
        let day = Day {
            feed: &self.feed,
            tt,
        };
        let query = Query {
            from,
            to,
            depart: at,
            buffer: 0,
        };
        let settings = Settings {
            model: DelayModel {
                scale,
                ..DelayModel::default()
            },
            seed: 1,
            samples: samples.max(1),
            parallel: false,
        };
        let scored = sim::compare(day, settings, query, &BUFFERS);
        if scored.is_empty() {
            return Err(JsError::new(&format!(
                "no way from {} to {} after {}",
                report::stop(day, from),
                report::stop(day, to),
                hhmm(at)
            )));
        }
        let fastest = scored
            .iter()
            .map(|p| p.itinerary.arrive)
            .min()
            .unwrap_or(NEVER);
        let plans: Vec<_> = scored
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let arrivals = p.arrivals();
                let changes: Vec<_> = change_slack(day, &p.itinerary)
                    .iter()
                    .enumerate()
                    .map(|(k, &slack)| {
                        // The same ratio the CLI prints: of the runs that made the ride before
                        // this change, the share that made this one too.
                        let made = p.made(k as u32 + 1) / p.made(k as u32).max(f64::MIN_POSITIVE);
                        json!({ "slack": minutes(slack), "made": pct(made), "share": made })
                    })
                    .collect();
                let stranded = arrivals.iter().filter(|&&t| t == NEVER).count();
                json!({
                    "title": title(i, p, fastest),
                    "scheduled": p.itinerary.arrive,
                    "onPaper": clock(p.itinerary.arrive),
                    "median": clock(percentile(&arrivals, 50.0)),
                    "p90": clock(percentile(&arrivals, 90.0)),
                    "p99": clock(percentile(&arrivals, 99.0)),
                    "clean": pct(p.clean()),
                    "stranded": (stranded > 0).then(|| pct(stranded as f64 / arrivals.len() as f64)),
                    "legs": legs(day, &p.itinerary),
                    "changes": changes,
                    "arrivals": arrivals,
                })
            })
            .collect();
        let out = json!({
            "header": header(day, query, date, settings),
            "text": report::plan(day, &scored, None),
            "plans": plans,
        });
        self.compared = Some(Compared {
            query,
            settings,
            scored,
        });
        to_json(&out)
    }

    /// The rider who knows every bus's real times, for the last comparison, over the same
    /// window `missed-it plan` gives it. Returns their arrivals and the CLI's full text.
    pub fn hindsight(&self) -> Result<String, JsError> {
        let (Some(c), Some(tt)) = (&self.compared, &self.timetable) else {
            return Err(JsError::new("plan a trip first"));
        };
        let day = Day {
            feed: &self.feed,
            tt,
        };
        let horizon = 2 * (c.scored[0].itinerary.arrive - c.query.depart) + 3600;
        let arrivals = sim::hindsight(day, c.settings, c.query, horizon);
        to_json(&json!({
            "median": clock(percentile(&arrivals, 50.0)),
            "p90": clock(percentile(&arrivals, 90.0)),
            "text": report::plan(day, &c.scored, Some(&arrivals)),
            "arrivals": arrivals,
        }))
    }
}

/// The heading `missed-it plan` gives a plan, from `report::plan`.
fn title(i: usize, p: &Scored, fastest: i32) -> String {
    let label = match (i, p.itinerary.arrive == fastest) {
        (0, true) => ": best bet, and the fastest on paper",
        (0, false) => ": best bet",
        (_, true) => ": fastest on paper",
        _ => "",
    };
    let buffer = if p.buffer == 0 {
        "no buffer".to_string()
    } else {
        format!("a {} min buffer", minutes(p.buffer))
    };
    format!("Planned with {buffer}{label}")
}

/// The first two lines of `missed-it plan`.
fn header(day: Day<'_>, q: Query, date: Date, s: Settings) -> String {
    let m = s.model;
    format!(
        "{} to {}, leaving {} on {date}\nDelays are simulated, not observed: {} runs, seed {}; buses leave the first stop {} s late on average, gain {} s per scheduled minute and spread {} s per root minute, scale {}.",
        report::stop(day, q.from),
        report::stop(day, q.to),
        hhmm(q.depart),
        s.samples,
        s.seed,
        m.start_mean,
        m.drift,
        m.sigma,
        m.scale
    )
}

/// The legs for drawing: stop indices along each ride, as `readme_data` writes them for the
/// README map, with times and route names.
fn legs(day: Day<'_>, j: &Itinerary) -> Vec<serde_json::Value> {
    let (feed, tt) = (day.feed, day.tt);
    j.legs
        .iter()
        .map(|leg| match *leg {
            Leg::Walk { from, to, secs } => {
                json!({ "walk": true, "from": from, "to": to, "minutes": minutes(secs) })
            }
            Leg::Ride {
                run,
                board,
                alight,
                stay,
            } => {
                let trip = tt.runs[run as usize].trip;
                let st = &feed.stop_times[feed.trips[trip as usize].stop_times.clone()];
                let (b, a) = (tt.conns[board as usize], tt.conns[alight as usize]);
                let stops: Vec<u32> = st[b.hop as usize..=a.hop as usize + 1]
                    .iter()
                    .map(|x| x.stop)
                    .collect();
                json!({
                    "walk": false,
                    "route": feed.route_of(trip).label(),
                    "headsign": feed.trips[trip as usize].headsign,
                    "dep": hhmm(b.dep),
                    "arr": hhmm(a.arr),
                    "stay": stay,
                    "stops": stops,
                })
            }
        })
        .collect()
}
