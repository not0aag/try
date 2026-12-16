/** What `Network.plan` and `Network.hindsight` return, and the messages to and from the worker. */

export const NEVER = 2147483647;

/** Times and shares come formatted by the library's own `report` helpers, as the CLI prints them. */
export interface Walk {
  walk: true;
  from: number;
  to: number;
  minutes: string;
}

export interface Ride {
  walk: false;
  route: string;
  headsign: string;
  dep: string;
  arr: string;
  stay: boolean;
  /** Stop indices from boarding to alighting. */
  stops: number[];
}

export interface Plan {
  title: string;
  /** Scheduled arrival, seconds after midnight. */
  scheduled: number;
  onPaper: string;
  median: string;
  p90: string;
  p99: string;
  /** Share of runs in which nothing was missed. */
  clean: string;
  stranded: string | null;
  legs: (Walk | Ride)[];
  /** `share` is the fraction of runs that made the change, of those that got that far. */
  changes: { slack: string; made: string; share: number }[];
  /** Arrival in each run, seconds after midnight, NEVER if stranded. */
  arrivals: number[];
}

export interface Comparison {
  /** The first two lines `missed-it plan` prints. */
  header: string;
  text: string;
  plans: Plan[];
}

export interface Hindsight {
  median: string;
  p90: string;
  text: string;
  arrivals: number[];
}

/** `[stop_id, stop_code, stop_name, lat, lon]` */
export type StopRow = [string, string, string, number, number];

export interface FeedInfo {
  version: string;
  first: string;
  last: string;
  stops: StopRow[];
}

export interface ToWorker {
  id: number;
  date: string;
  from: number;
  to: number;
  at: number;
  samples: number;
  scale: number;
}

export type FromWorker =
  | { kind: 'ready'; feed: FeedInfo; shapes: ArrayBuffer }
  | { kind: 'plan'; id: number; plan: Comparison }
  | { kind: 'hindsight'; id: number; hindsight: Hindsight }
  | { kind: 'error'; id?: number; message: string };

/** Route shapes as [lon, lat] pairs, from the tail of carta.bin (see examples/pack.rs). */
export function readShapes(buf: ArrayBuffer): [number, number][][] {
  const b = new Uint8Array(buf);
  let at = 0;
  const uint = () => {
    let v = 0;
    let scale = 1;
    for (;;) {
      const x = b[at++];
      v += (x & 0x7f) * scale;
      if (x < 0x80) return v;
      scale *= 128;
    }
  };
  const int = () => {
    const v = uint();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  const lines: [number, number][][] = [];
  let x = 0;
  let y = 0;
  for (let n = uint(); n > 0; n--) {
    const line: [number, number][] = [];
    for (let k = uint(); k > 0; k--) {
      x += int();
      y += int();
      line.push([x / 1e5, y / 1e5]);
    }
    lines.push(line);
  }
  return lines;
}

/** Like the library's `hhmm`: rounds down, keeps hours past 23. */
export function clock(t: number): string {
  const s = Math.max(0, t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}`;
}

/** Share of `arrivals` at or before each time in `times`. */
export function arrivedBy(arrivals: number[], times: number[]): number[] {
  const sorted = [...arrivals].sort((a, b) => a - b);
  let k = 0;
  return times.map((t) => {
    while (k < sorted.length && sorted[k] <= t) k++;
    return k / sorted.length;
  });
}

export function parseClock(s: string): number | undefined {
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 : undefined;
}
