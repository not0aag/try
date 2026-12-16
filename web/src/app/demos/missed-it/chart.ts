import { NEVER, arrivedBy, clock } from './trip';

export interface Series {
  arrivals: number[];
  /** Scheduled arrival, marked with a triangle. */
  scheduled?: number;
  colour: string;
  dashed: boolean;
}

function nearestRank(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1];
}

/**
 * The share of runs that had arrived by each minute, one curve per plan, laid out like the
 * chart `missed-it plan --svg` draws (src/svg.rs): the time axis runs from the earliest
 * arrival to the 99.5th percentile of the slowest plan, in whole minutes.
 */
export function drawArrivals(canvas: HTMLCanvasElement, series: Series[]): void {
  const ctx = canvas.getContext('2d');
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!ctx || w === 0) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(canvas);
  const colour = (name: string) => css.getPropertyValue(name).trim();

  const finite = series.map((s) => s.arrivals.filter((t) => t !== NEVER).sort((a, b) => a - b));
  const lows = finite.map((f, i) => f[0] ?? series[i].scheduled).filter((t) => t !== undefined);
  if (lows.length === 0) return;
  const lo0 = Math.min(...lows);
  const hi0 = Math.max(...finite.map((f) => (f.length ? nearestRank(f, 99.5) : lo0 + 600)));
  const lo = (Math.floor(lo0 / 60) - 1) * 60;
  const hi = (Math.ceil(hi0 / 60) + 1) * 60;

  const [left, right, top, bottom] = [40, 10, 8, 26];
  const pw = w - left - right;
  const ph = h - top - bottom;
  const x = (t: number) => left + (pw * (Math.min(Math.max(t, lo), hi) - lo)) / (hi - lo);
  const y = (p: number) => top + ph * (1 - p);

  ctx.clearRect(0, 0, w, h);
  ctx.font = '12px system-ui, sans-serif';
  ctx.lineWidth = 1;
  ctx.fillStyle = colour('--dim');
  ctx.textAlign = 'right';
  for (let k = 0; k <= 10; k++) {
    const strong = k === 5 || k === 9;
    ctx.strokeStyle = strong ? colour('--line') : colour('--ink-3');
    ctx.beginPath();
    ctx.moveTo(left, y(k / 10));
    ctx.lineTo(left + pw, y(k / 10));
    ctx.stroke();
    if (strong || k === 0 || k === 10) ctx.fillText(`${k * 10}%`, left - 5, y(k / 10) + 4);
  }
  const spanMin = (hi - lo) / 60;
  const maxTicks = Math.max(2, Math.floor(pw / 56));
  const step = ([1, 2, 5, 10, 15, 20, 30, 60].find((m) => spanMin / m <= maxTicks) ?? 60) * 60;
  ctx.textAlign = 'center';
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) {
    ctx.fillText(clock(t), x(t), top + ph + 18);
  }

  const times: number[] = [];
  for (let t = lo; t <= hi; t += 15) times.push(t);
  series.forEach((s, i) => {
    const share = arrivedBy(s.arrivals, times);
    ctx.strokeStyle = s.colour;
    ctx.lineWidth = 2;
    ctx.setLineDash(s.dashed ? [5, 4] : []);
    ctx.beginPath();
    times.forEach((t, k) =>
      k === 0 ? ctx.moveTo(x(t), y(share[k])) : ctx.lineTo(x(t), y(share[k])),
    );
    ctx.stroke();
    ctx.setLineDash([]);
    if (s.scheduled !== undefined) {
      const sx = x(s.scheduled);
      const sy = top + ph - 1 - (i % 3) * 3;
      ctx.fillStyle = s.colour;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 9);
      ctx.lineTo(sx - 5, sy);
      ctx.lineTo(sx + 5, sy);
      ctx.fill();
    }
  });
}
