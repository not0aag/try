/** Shapes of the JSON the wasm wrapper returns (serde's output of umbra's own types). */

export type EclipseKind = 'partial' | 'total' | 'annular' | 'hybrid';

export interface Greatest {
  ut: string;
  kind: EclipseKind;
  gamma: number;
  place: { lat: number; lon: number } | null;
  magnitude: number;
  sun_altitude_deg: number;
  width_km: number | null;
  duration_s: number | null;
}

export interface Listed {
  greatest: Greatest;
  /** The line `umbra list` prints. */
  line: string;
}

/** [lat, lon] */
export type LatLon = [number, number];

export interface PathRow {
  ut: string;
  central: LatLon;
  north: LatLon | null;
  south: LatLon | null;
}

export interface Zone {
  window: [number, number, number, number];
  levels: { level: number; segments: [number, number, number, number][] }[];
}

export interface Contact {
  ut: string;
  sun_altitude_deg: number;
  sun_azimuth_deg: number;
}

export interface Local {
  kind: 'partial' | 'total' | 'annular';
  c1: Contact | null;
  c2: Contact | null;
  max: Contact;
  c3: Contact | null;
  c4: Contact | null;
  magnitude: number;
  obscuration: number;
  central_duration_s: number | null;
}

export type ContactName = 'c1' | 'c2' | 'max' | 'c3' | 'c4';

export interface Seen {
  local: Local | null;
  /** Hours of each contact from the elements' reference time, for `disc`. */
  hours: Record<ContactName, number | null> | null;
  /** What `umbra where` prints. */
  text: string;
}

/** See `Sky::disc` in wasm/umbra/src/lib.rs. */
export interface Disc {
  t: number;
  clock: string;
  u: number;
  v: number;
  sun: number;
  moon: number;
  altitude: number;
  hidden: number;
}

export type Ask =
  | { kind: 'pick'; date: string }
  | { kind: 'zone'; date: string }
  | { kind: 'where'; date: string; lat: number; lon: number }
  | { kind: 'disc'; date: string; lat: number; lon: number; t: number };

export type Answer =
  | { kind: 'list'; eclipses: Listed[]; ms: number }
  | { kind: 'pick'; date: string; line: string; greatest: Greatest; path: PathRow[] }
  | { kind: 'zone'; date: string; zone: Zone; ms: number }
  | { kind: 'where'; date: string; lat: number; lon: number; seen: Seen }
  | { kind: 'disc'; date: string; lat: number; lon: number; disc: Disc }
  | { kind: 'error'; message: string };

/** `umbra`'s duration format: 1m22.8s. */
export function duration(s: number): string {
  const tenths = Math.round(s * 10);
  const m = Math.floor(tenths / 600);
  const rest = tenths % 600;
  return `${m}m${String(Math.floor(rest / 10)).padStart(2, '0')}.${rest % 10}s`;
}
