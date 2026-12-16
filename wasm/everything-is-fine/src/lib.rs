//! The `fine` simulator for the browser. A [`Cluster`] holds the options the `fine` command line
//! takes (`--nodes`, `--chaos`, `--bug`, `--no-noop`) and builds its settings and fault plan the
//! way `src/bin/fine.rs` does, so a seed gives the same run here as there.

use fine::faults::{Intensity, Planned, generate, narrate};
use fine::raft::{Bug, Dest};
use fine::shrink::shrink;
use fine::sim::{Hop, Outcome, Settings, Violation, run, run_traced};
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

/// Message kinds in the order the page's legend uses; a hop's kind is sent as its position here.
const KINDS: [&str; 6] = ["request-vote", "vote", "vote-refused", "append", "heartbeat", "append-reply"];

/// Operations listed for a linearizability failure, as many as `fine run` prints.
const SHOWN_OPS: usize = 12;

#[wasm_bindgen]
pub struct Cluster {
    nodes: usize,
    intensity: Intensity,
    bugs: Vec<Bug>,
    noop: bool,
}

#[wasm_bindgen]
impl Cluster {
    /// `chaos` is `low`, `medium` or `high`; `bugs` is a comma-separated list of `--bug` names.
    #[wasm_bindgen(constructor)]
    pub fn new(nodes: usize, chaos: &str, bugs: &str, noop: bool) -> Result<Cluster, JsError> {
        if !(1..=9).contains(&nodes) {
            return Err(JsError::new("nodes must be between 1 and 9"));
        }
        let intensity = match chaos {
            "low" => Intensity::LOW,
            "medium" => Intensity::default(),
            "high" => Intensity::HIGH,
            other => return Err(JsError::new(&format!("unknown chaos level {other}"))),
        };
        let bugs = bugs
            .split(',')
            .filter(|b| !b.is_empty())
            .map(|b| match b {
                "forget-vote" => Ok(Bug::ForgetVote),
                "stale-read" => Ok(Bug::StaleRead),
                "skip-log-check" => Ok(Bug::SkipLogCheck),
                "commit-old-term" => Ok(Bug::CommitOldTerm),
                other => Err(JsError::new(&format!("unknown bug {other}"))),
            })
            .collect::<Result<_, _>>()?;
        Ok(Cluster {
            nodes,
            intensity,
            bugs,
            noop,
        })
    }

    fn settings(&self, seed: u64) -> Settings {
        let mut s = Settings::new(seed);
        s.raft.nodes = self.nodes;
        s.raft.bugs = self.bugs.clone();
        s.raft.noop_on_election = self.noop;
        s
    }

    fn plan(&self, s: &Settings) -> Vec<Planned> {
        generate(s.seed, s.raft.nodes, s.duration, self.intensity)
    }

    /// One seed, traced, as JSON for the replay (see [`replay`]).
    pub fn run(&self, seed: u64) -> String {
        let s = self.settings(seed);
        let (outcome, hops) = run_traced(&s, &self.plan(&s));
        replay(&outcome, &hops).to_string()
    }

    /// What `fine shrink` does for this seed, as JSON: the plan's size before, the reruns it
    /// took, the shrunk run traced for the replay, and the library's timeline picture of it.
    /// `null` when the seed doesn't fail.
    pub fn shrink(&self, seed: u64) -> String {
        let s = self.settings(seed);
        let plan = self.plan(&s);
        let Some(small) = shrink(&s, &plan) else {
            return "null".into();
        };
        let (outcome, hops) = run_traced(&s, &small.plan);
        let (from, until) = fine::svg::window(&small.outcome);
        json!({
            "before": plan.len(),
            "runs": small.runs,
            "replay": replay(&outcome, &hops),
            "svg": fine::svg::timeline(&small.outcome, from, until),
        })
        .to_string()
    }

    /// The verdict on one untraced run, for sweeps: `[code, description]`, where code 0 is
    /// fine, 1 two leaders, 2 diverged logs, 3 not linearizable and 4 probably fine (the
    /// checker gave up on a key).
    pub fn check(&self, seed: u64) -> String {
        let s = self.settings(seed);
        let o = run(&s, &self.plan(&s));
        let code = match &o.violation {
            None if o.stats.undecided_keys > 0 => 4,
            None => 0,
            Some(Violation::TwoLeaders { .. }) => 1,
            Some(Violation::Diverged { .. }) => 2,
            Some(Violation::NotLinearizable { .. }) => 3,
        };
        json!([code, o.violation.map(|v| v.describe())]).to_string()
    }
}

/// When the violation was detected; for a linearizability failure, the last answer in the
/// shortest failing prefix (as `fine::shrink` decides it).
fn detected_at(v: &Violation) -> u64 {
    match v {
        Violation::TwoLeaders { at, .. } | Violation::Diverged { at, .. } => *at,
        Violation::NotLinearizable { ops, .. } => ops.iter().filter_map(|o| o.ret).max().unwrap_or(0),
    }
}

/// A run for the page: the plan with its narration, the marks, the verdict, the counters, and
/// every message between nodes as six numbers (sent, arrives or -1, from, to, kind, delivered).
/// Client traffic is left out of the hops; the clients' side shows up in the verdict.
fn replay(o: &Outcome, hops: &[Hop]) -> Value {
    let mut flat: Vec<i64> = Vec::new();
    for h in hops {
        let (Dest::Node(from), Dest::Node(to)) = (h.from, h.to) else {
            continue;
        };
        let kind = KINDS.iter().position(|k| *k == h.kind).unwrap_or(KINDS.len());
        flat.extend([
            h.sent as i64,
            h.arrives.map_or(-1, |t| t as i64),
            from as i64,
            to as i64,
            kind as i64,
            i64::from(h.delivered),
        ]);
    }
    let violation = o.violation.as_ref().map(|v| {
        let ops = match v {
            Violation::NotLinearizable { ops, .. } => ops.as_slice(),
            _ => &[],
        };
        json!({
            "text": v.describe(),
            "at": detected_at(v),
            "total_ops": ops.len(),
            "ops": &ops[ops.len().saturating_sub(SHOWN_OPS)..],
        })
    });
    json!({
        "seed": o.settings.seed.to_string(),
        "nodes": o.settings.raft.nodes,
        "end": o.end,
        "plan": o.plan.iter().map(|p| json!({ "at": p.at, "story": narrate(p) })).collect::<Vec<_>>(),
        "marks": o.marks,
        "hops": flat,
        "violation": violation,
        "stats": o.stats,
    })
}
