/**
 * The shapes the wasm crate returns (wasm/everything-is-fine/src/lib.rs), and a reader that
 * answers "what did the cluster look like at simulated time t" from a traced run. It follows
 * `Replay` in the repo's scripts/readme_images.py, which drew cluster.gif from the same trace.
 */

export type Role = 'follower' | 'candidate' | 'leader';

export type Fault =
  | { fault: 'partition'; groups: number[] }
  | { fault: 'heal' }
  | { fault: 'crash'; node: number }
  | { fault: 'restart'; node: number }
  | { fault: 'lossy'; percent: number }
  | { fault: 'calm' };

export type Mark =
  | { kind: 'role'; t: number; node: number; role: Role; term: number }
  | { kind: 'fault'; t: number; fault: Fault; story: string };

export interface Operation {
  client: number;
  key: number;
  write: number | null;
  call: number;
  ret: number | null;
  read: number | null;
}

export interface Stats {
  messages: number;
  dropped: number;
  elections: number;
  committed: number;
  completed: number;
  pending: number;
  events: number;
  undecided_keys: number;
}

export interface Run {
  seed: string;
  nodes: number;
  end: number;
  plan: { at: number; story: string }[];
  marks: Mark[];
  /** Six numbers per message between nodes: sent, arrives (-1 if lost on the way out), from, to, kind, delivered. */
  hops: number[];
  violation: { text: string; at: number; total_ops: number; ops: Operation[] } | null;
  stats: Stats;
}

export interface Shrunk {
  before: number;
  runs: number;
  replay: Run;
  svg: string;
}

export type Bug = '' | 'forget-vote' | 'stale-read' | 'skip-log-check' | 'commit-old-term';

/** The `fine` command-line options the page offers. */
export interface Options {
  nodes: number;
  chaos: 'low' | 'medium' | 'high';
  bug: Bug;
  noNoop: boolean;
}

export type ToWorker =
  | { kind: 'run'; id: number; options: Options; seed: string }
  | { kind: 'sweep'; options: Options; from: number; count: number };

export type FromWorker =
  | { kind: 'run'; id: number; run: Run }
  | { kind: 'shrunk'; id: number; shrunk: Shrunk }
  | { kind: 'sweep'; done: number; codes: Uint8Array; failed: [number, string][] }
  | { kind: 'error'; id?: number; message: string };

/** Position in `KINDS` in lib.rs. */
export const Kind = { RequestVote: 0, Vote: 1, VoteRefused: 2, Append: 3, Heartbeat: 4, AppendReply: 5 } as const;

/** Longest a message can be in the air: the simulator's slow delay tops out at 400 ms. */
export const LONGEST_FLIGHT = 400_000;

export type Vote = number | 'forgot' | null;

export interface Snapshot {
  role: Role[];
  term: number[];
  down: boolean[];
  groups: number[] | null;
  vote: Vote[];
  lossPercent: number | null;
}

export type Tone = 'fault' | 'back' | 'leader' | 'candidate';

export interface StoryLine {
  t: number;
  text: string;
  tone: Tone;
}

/** Seconds with three decimals, as `fmt_t` in sim.rs prints them. */
export function fmtT(us: number): string {
  return `${Math.floor(us / 1e6)}.${String(Math.floor((us % 1e6) / 1000)).padStart(3, '0')}s`;
}

export class Replay {
  readonly story: StoryLine[];
  /** Per node: each granted vote (when, to whom, in which term) and, with forget-vote, each crash. */
  private readonly votes: { t: number; to: number | 'forgot'; term: number }[][];

  constructor(
    readonly run: Run,
    forgetsVotes: boolean,
  ) {
    this.story = run.marks.flatMap((m): StoryLine[] => {
      if (m.kind === 'fault') return [{ t: m.t, text: m.story, tone: m.fault.fault === 'restart' ? 'back' : 'fault' }];
      if (m.role === 'leader') return [{ t: m.t, text: `n${m.node} becomes leader of term ${m.term}.`, tone: 'leader' }];
      if (m.role === 'candidate') return [{ t: m.t, text: `n${m.node} asks for votes in term ${m.term}.`, tone: 'candidate' }];
      return [];
    });
    this.votes = Array.from({ length: run.nodes }, () => []);
    const h = run.hops;
    for (let i = 0; i < h.length; i += 6) {
      if (h[i + 4] === Kind.Vote) this.votes[h[i + 2]].push({ t: h[i], to: h[i + 3], term: this.termAt(h[i + 2], h[i]) });
    }
    if (forgetsVotes) {
      for (const m of run.marks) {
        if (m.kind === 'fault' && m.fault.fault === 'crash') {
          const node = m.fault.node;
          this.votes[node].push({ t: m.t, to: 'forgot', term: this.termAt(node, m.t) });
        }
      }
      for (const v of this.votes) v.sort((a, b) => a.t - b.t);
    }
  }

  get hopCount(): number {
    return this.run.hops.length / 6;
  }

  private termAt(node: number, t: number): number {
    let term = 0;
    for (const m of this.run.marks) {
      if (m.t > t) break;
      if (m.kind === 'role' && m.node === node) term = m.term;
    }
    return term;
  }

  at(t: number): Snapshot {
    const n = this.run.nodes;
    const role: Role[] = Array(n).fill('follower');
    const term: number[] = Array(n).fill(0);
    const down: boolean[] = Array(n).fill(false);
    let groups: number[] | null = null;
    let lossPercent: number | null = null;
    for (const m of this.run.marks) {
      if (m.t > t) break;
      if (m.kind === 'role') {
        role[m.node] = m.role;
        term[m.node] = m.term;
        down[m.node] = false;
        continue;
      }
      const f = m.fault;
      if (f.fault === 'crash') down[f.node] = true;
      else if (f.fault === 'partition') groups = f.groups;
      else if (f.fault === 'heal') groups = null;
      else if (f.fault === 'lossy') lossPercent = f.percent;
      else if (f.fault === 'calm') lossPercent = null;
    }
    const vote: Vote[] = this.votes.map((events, node) => {
      let last: Vote = null;
      for (const v of events) {
        if (v.t > t) break;
        last = v.term === term[node] ? v.to : null;
      }
      return last;
    });
    return { role, term, down, groups, vote, lossPercent };
  }

  /** How many story lines have happened by time t. */
  storyCount(t: number): number {
    return firstAfter(this.story.length, (i) => this.story[i].t > t);
  }

  /** Index of the first message sent at or after time t. Messages are recorded in send order. */
  firstHopFrom(t: number): number {
    const h = this.run.hops;
    return firstAfter(this.hopCount, (i) => h[i * 6] >= t);
  }
}

/** The smallest i in [0, len) with pred(i), for a predicate that is false then true; len if none. */
function firstAfter(len: number, pred: (i: number) => boolean): number {
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pred(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
