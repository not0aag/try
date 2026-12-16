//! A compact binary form of a loaded [`Feed`], so the browser gets the same struct that
//! `Feed::load` builds without the 8 MB of CSV it is built from.
//!
//! `Feed::load` reads files from a directory, which a browser does not have, so
//! `examples/pack.rs` runs it natively on the unzipped feed and writes the result with
//! [`write_feed`]. [`read_feed`] rebuilds every field the router and simulator read. Two
//! fields are left empty because nothing after loading reads them: `Trip::id` (only in
//! load errors) and `Trip::block` (already turned into `Trip::continues`).
//!
//! Integers are LEB128, signed ones zigzagged first. Trips share stop patterns and running
//! times, so each distinct stop sequence and each distinct list of time gaps is stored once.

use std::collections::HashMap;

use missed_it::date::Date;
use missed_it::gtfs::{Feed, Route, Service, Stop, StopTime, Trip};

const MAGIC: &[u8; 4] = b"MIT1";

#[derive(Default)]
pub struct Writer {
    pub bytes: Vec<u8>,
}

impl Writer {
    pub fn uint(&mut self, mut v: u64) {
        loop {
            let b = (v & 0x7f) as u8;
            v >>= 7;
            if v == 0 {
                self.bytes.push(b);
                return;
            }
            self.bytes.push(b | 0x80);
        }
    }

    pub fn int(&mut self, v: i64) {
        self.uint(((v << 1) ^ (v >> 63)) as u64);
    }

    fn str(&mut self, s: &str) {
        self.uint(s.len() as u64);
        self.bytes.extend_from_slice(s.as_bytes());
    }

    fn date(&mut self, d: Date) {
        let (y, m, day) = d.ymd();
        self.uint(y as u64);
        self.uint(u64::from(m));
        self.uint(u64::from(day));
    }
}

/// Why a packed feed could not be read.
#[derive(Debug)]
pub struct BadPack(pub &'static str);

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn byte(&mut self) -> Result<u8, BadPack> {
        let b = *self
            .bytes
            .get(self.at)
            .ok_or(BadPack("the file ends early"))?;
        self.at += 1;
        Ok(b)
    }

    fn uint(&mut self) -> Result<u64, BadPack> {
        let mut v = 0u64;
        for shift in (0..64).step_by(7) {
            let b = self.byte()?;
            v |= u64::from(b & 0x7f) << shift;
            if b & 0x80 == 0 {
                return Ok(v);
            }
        }
        Err(BadPack("a number runs past 64 bits"))
    }

    fn u32(&mut self) -> Result<u32, BadPack> {
        u32::try_from(self.uint()?).map_err(|_| BadPack("a count is too large"))
    }

    fn int(&mut self) -> Result<i64, BadPack> {
        let v = self.uint()?;
        Ok((v >> 1) as i64 ^ -((v & 1) as i64))
    }

    fn i32(&mut self) -> Result<i32, BadPack> {
        i32::try_from(self.int()?).map_err(|_| BadPack("a time is out of range"))
    }

    fn str(&mut self) -> Result<String, BadPack> {
        let n = self.uint()? as usize;
        let end = self.at.checked_add(n).filter(|&e| e <= self.bytes.len());
        let s = &self.bytes[self.at..end.ok_or(BadPack("the file ends early"))?];
        self.at += n;
        String::from_utf8(s.to_vec()).map_err(|_| BadPack("a name is not UTF-8"))
    }

    fn date(&mut self) -> Result<Date, BadPack> {
        let (y, m, d) = (self.uint()?, self.u32()?, self.u32()?);
        Date::new(y as i32, m, d).ok_or(BadPack("a date does not exist"))
    }

    fn index(&mut self, len: usize) -> Result<u32, BadPack> {
        let i = self.u32()?;
        if (i as usize) < len {
            Ok(i)
        } else {
            Err(BadPack("an index points past its table"))
        }
    }
}

/// Coordinates in the feed have six decimals, and an integer number of microdegrees divided by
/// 1e6 rounds to the same `f64` that parsing the decimal text does, so they survive exactly.
fn micro(deg: f64) -> i64 {
    let m = (deg * 1e6).round() as i64;
    assert_eq!(
        m as f64 / 1e6,
        deg,
        "coordinate {deg} has more than six decimals"
    );
    m
}

fn flags(st: &StopTime) -> u8 {
    u8::from(st.timepoint) | u8::from(st.pickup) << 1 | u8::from(st.drop_off) << 2
}

/// Interns `key`, returning its index in `table`.
fn intern<K: Clone + Eq + std::hash::Hash>(
    table: &mut Vec<K>,
    index: &mut HashMap<K, u32>,
    key: K,
) -> u32 {
    *index.entry(key.clone()).or_insert_with(|| {
        table.push(key);
        table.len() as u32 - 1
    })
}

/// Writes `feed` in the packed form. Panics if the feed is not as `Feed::load` leaves it.
pub fn write_feed(feed: &Feed) -> Vec<u8> {
    let mut w = Writer::default();
    w.bytes.extend_from_slice(MAGIC);
    w.str(&feed.timezone);
    w.str(&feed.version);

    w.uint(feed.stops.len() as u64);
    let (mut lat, mut lon) = (0, 0);
    for s in &feed.stops {
        w.str(&s.id);
        w.str(&s.code);
        w.str(&s.name);
        let (a, b) = (micro(s.lat), micro(s.lon));
        w.int(a - lat);
        w.int(b - lon);
        (lat, lon) = (a, b);
    }

    w.uint(feed.routes.len() as u64);
    for r in &feed.routes {
        w.str(&r.id);
        w.str(&r.short_name);
        w.str(&r.long_name);
    }

    w.uint(feed.services.len() as u64);
    for s in &feed.services {
        w.str(&s.id);
        w.uint(
            s.weekdays
                .iter()
                .enumerate()
                .map(|(i, &on)| u64::from(on) << i)
                .sum(),
        );
        match s.range {
            Some((a, b)) => {
                w.uint(1);
                w.date(a);
                w.date(b);
            }
            None => w.uint(0),
        }
        for days in [&s.added, &s.removed] {
            w.uint(days.len() as u64);
            for &d in days {
                w.date(d);
            }
        }
    }

    let (mut headsigns, mut headsign_ix) = (Vec::new(), HashMap::new());
    let (mut patterns, mut pattern_ix) = (Vec::new(), HashMap::new());
    let (mut gaps, mut gap_ix) = (Vec::new(), HashMap::new());
    let mut rows = Vec::with_capacity(feed.trips.len());
    let mut next = 0;
    for t in &feed.trips {
        assert_eq!(t.stop_times.start, next, "stop times are not in trip order");
        next = t.stop_times.end;
        let st = &feed.stop_times[t.stop_times.clone()];
        let pattern: Vec<(u32, u8)> = st.iter().map(|x| (x.stop, flags(x))).collect();
        let mut gap = Vec::with_capacity(2 * st.len());
        let mut prev = st[0].arr;
        for x in st {
            gap.push(x.arr - prev);
            gap.push(x.dep - x.arr);
            prev = x.dep;
        }
        rows.push((
            intern(&mut headsigns, &mut headsign_ix, t.headsign.clone()),
            intern(&mut patterns, &mut pattern_ix, pattern),
            intern(&mut gaps, &mut gap_ix, gap),
            st[0].arr,
        ));
    }
    assert_eq!(next, feed.stop_times.len(), "stop times outside any trip");

    w.uint(headsigns.len() as u64);
    for h in &headsigns {
        w.str(h);
    }
    w.uint(patterns.len() as u64);
    for p in &patterns {
        w.uint(p.len() as u64);
        for &(stop, f) in p {
            w.uint(u64::from(stop));
            w.uint(u64::from(f));
        }
    }
    w.uint(gaps.len() as u64);
    for g in &gaps {
        w.uint(g.len() as u64 / 2);
        for &x in g {
            w.int(i64::from(x));
        }
    }
    w.uint(feed.trips.len() as u64);
    for (t, &(headsign, pattern, gap, start)) in feed.trips.iter().zip(&rows) {
        w.uint(u64::from(t.route));
        w.uint(u64::from(t.service));
        w.uint(u64::from(headsign));
        w.uint(t.continues.map_or(0, |c| u64::from(c) + 1));
        w.uint(u64::from(pattern));
        w.uint(u64::from(gap));
        w.int(i64::from(start));
    }
    w.bytes
}

/// Rebuilds the feed that [`write_feed`] was given, less trip ids and block ids.
pub fn read_feed(bytes: &[u8]) -> Result<Feed, BadPack> {
    if bytes.get(..4) != Some(MAGIC.as_slice()) {
        return Err(BadPack("not a packed feed"));
    }
    let mut r = Reader { bytes, at: 4 };
    let mut feed = Feed {
        timezone: r.str()?,
        version: r.str()?,
        ..Feed::default()
    };

    let (mut lat, mut lon) = (0i64, 0i64);
    for _ in 0..r.uint()? {
        let (id, code, name) = (r.str()?, r.str()?, r.str()?);
        lat += r.int()?;
        lon += r.int()?;
        feed.stops.push(Stop {
            id,
            code,
            name,
            lat: lat as f64 / 1e6,
            lon: lon as f64 / 1e6,
        });
    }

    for _ in 0..r.uint()? {
        feed.routes.push(Route {
            id: r.str()?,
            short_name: r.str()?,
            long_name: r.str()?,
        });
    }

    for _ in 0..r.uint()? {
        let id = r.str()?;
        let bits = r.uint()?;
        let range = match r.uint()? {
            0 => None,
            _ => Some((r.date()?, r.date()?)),
        };
        let mut lists = [Vec::new(), Vec::new()];
        for list in &mut lists {
            for _ in 0..r.uint()? {
                list.push(r.date()?);
            }
        }
        let [added, removed] = lists;
        feed.services.push(Service {
            id,
            weekdays: std::array::from_fn(|i| bits >> i & 1 == 1),
            range,
            added,
            removed,
        });
    }

    let headsigns = (0..r.uint()?)
        .map(|_| r.str())
        .collect::<Result<Vec<_>, _>>()?;
    let mut patterns = Vec::new();
    for _ in 0..r.uint()? {
        let n = r.uint()?;
        let mut p = Vec::new();
        for _ in 0..n {
            let stop = r.index(feed.stops.len())?;
            let f = r.uint()?;
            p.push((stop, f));
        }
        patterns.push(p);
    }
    let mut gaps = Vec::new();
    for _ in 0..r.uint()? {
        let n = r.uint()?;
        gaps.push((0..2 * n).map(|_| r.i32()).collect::<Result<Vec<_>, _>>()?);
    }

    let n_trips = r.uint()? as usize;
    for _ in 0..n_trips {
        let route = r.index(feed.routes.len())?;
        let service = r.index(feed.services.len())?;
        let headsign = r.index(headsigns.len())? as usize;
        let continues = match r.uint()? {
            0 => None,
            c if (c as usize) <= n_trips => Some(c as u32 - 1),
            _ => return Err(BadPack("a trip continues one that does not exist")),
        };
        let pattern = &patterns[r.index(patterns.len())? as usize];
        let gap = &gaps[r.index(gaps.len())? as usize];
        if gap.len() != 2 * pattern.len() {
            return Err(BadPack("a trip's times do not match its stops"));
        }
        let mut t = r.i32()?;
        let start = feed.stop_times.len();
        for (&(stop, f), g) in pattern.iter().zip(gap.chunks(2)) {
            let arr = t + g[0];
            t = arr + g[1];
            feed.stop_times.push(StopTime {
                stop,
                arr,
                dep: t,
                timepoint: f & 1 != 0,
                pickup: f & 2 != 0,
                drop_off: f & 4 != 0,
            });
        }
        feed.trips.push(Trip {
            id: String::new(),
            route,
            service,
            headsign: headsigns[headsign].clone(),
            block: String::new(),
            continues,
            stop_times: start..feed.stop_times.len(),
        });
    }
    if r.at != bytes.len() {
        return Err(BadPack("bytes left over after the last trip"));
    }
    Ok(feed)
}
