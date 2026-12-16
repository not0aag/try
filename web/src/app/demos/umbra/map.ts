/**
 * The map projection of `umbra map` (src/render.rs): longitude scaled by the cosine of the
 * window's middle latitude, latitude linear, over a window that may run past 180 degrees.
 */
export interface Frame {
  lonMin: number;
  lonMax: number;
  latMin: number;
  latMax: number;
  cos0: number;
  /** CSS pixels per degree of latitude. */
  scale: number;
  width: number;
  height: number;
}

export function frame(window: [number, number, number, number], width: number): Frame {
  const [lonMin, lonMax, latMin, latMax] = window;
  const cos0 = Math.max(Math.cos(((latMin + latMax) / 2) * (Math.PI / 180)), 0.3);
  const scale = width / ((lonMax - lonMin) * cos0);
  return { lonMin, lonMax, latMin, latMax, cos0, scale, width, height: (latMax - latMin) * scale };
}

/** Position of a longitude already unwrapped into the window's numbering. */
export function xy(f: Frame, lon: number, lat: number): [number, number] {
  return [(lon - f.lonMin) * f.cos0 * f.scale, (f.latMax - lat) * f.scale];
}

/** The place under a point of the map, longitude in -180..180. */
export function lonLat(f: Frame, x: number, y: number): [number, number] {
  const lon = f.lonMin + x / (f.cos0 * f.scale);
  const lat = f.latMax - y / f.scale;
  return [wrap180(lon), Math.max(-90, Math.min(90, lat))];
}

export function wrap180(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

/** Moves the first longitude into [lonMin, lonMin + 360) and each later one to the copy
 * nearest the one before, so a line crossing 180 degrees doesn't jump across the map. */
export function unwrap(f: Frame, lonLats: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [lon, lat] of lonLats) {
    const prev = out.at(-1);
    const l = prev
      ? prev[0] + wrap180(lon - prev[0])
      : f.lonMin + ((((lon - f.lonMin) % 360) + 360) % 360);
    out.push([l, lat]);
  }
  return out;
}

/** True if consecutive longitudes jump by more than 180 degrees (render.rs `crosses`). */
export function crosses(lons: number[]): boolean {
  return lons.some((l, i) => i > 0 && Math.abs(l - lons[i - 1]) > 180);
}

/** assets/ne_110m_land.txt: one ring per line, "lon,lat lon,lat ...", # for comments. */
export function parseLand(text: string): [number, number][][] {
  return text
    .split('\n')
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.split(' ').map((p) => p.split(',').map(Number) as [number, number]));
}
