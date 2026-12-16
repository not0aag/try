import { Kind, LONGEST_FLIGHT, Replay } from './replay';

/** Colours read from styles.css once the page is up. */
export interface Palette {
  ink: string;
  ink3: string;
  line: string;
  text: string;
  muted: string;
  dim: string;
  sun: string;
  coral: string;
  rose: string;
  sand: string;
  bad: string;
}

export function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    ink: v('--ink'),
    ink3: v('--ink-3'),
    line: v('--line'),
    text: v('--text'),
    muted: v('--muted'),
    dim: v('--dim'),
    sun: v('--sun'),
    coral: v('--coral'),
    rose: v('--rose'),
    sand: v('--sand'),
    bad: v('--bad'),
  };
}

/** A message lost on the way out flies halfway over this long and vanishes, as in cluster.gif. */
const LOST_LIFE = 6000;
/** A message that reached a crashed or cut-off node stays visible this long at the door. */
const DEAD_LINGER = 2500;

/**
 * Draws the cluster at simulated time t, in CSS pixels. `step` is how far the clock moved since
 * the last frame; messages that landed in that span leave a faint line, so traffic still shows
 * at speeds where each message lasts less than a frame.
 */
export function drawCluster(ctx: CanvasRenderingContext2D, w: number, h: number, rep: Replay, t: number, step: number, p: Palette): void {
  const n = rep.run.nodes;
  const cx = w / 2;
  const cy = h / 2;
  const fit = Math.min(w / 2 - 50, h / 2 - 58);
  const nr = Math.max(17, Math.min(32, fit * 0.24));
  // Two lines of label sit nr + 26 px beyond the top and bottom nodes; keep them on the canvas.
  const r = Math.max(40, Math.min(fit, h / 2 - nr - 34));
  const scale = nr / 46;
  const angle = (i: number) => ((-90 + (360 * i) / n) * Math.PI) / 180;
  const pos = Array.from({ length: n }, (_, i) => [cx + r * Math.cos(angle(i)), cy + r * Math.sin(angle(i))]);
  const s = rep.at(t);
  ctx.clearRect(0, 0, w, h);

  if (s.groups && new Set(s.groups).size > 1) {
    ctx.strokeStyle = p.bad;
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 7]);
    for (let g = 0; g < n; g++) {
      if (s.groups[g] === s.groups[(g + 1) % n]) continue;
      const a = angle(g + 0.5);
      ctx.beginPath();
      ctx.moveTo(cx + 0.3 * r * Math.cos(a), cy + 0.3 * r * Math.sin(a));
      ctx.lineTo(cx + 1.35 * r * Math.cos(a), cy + 1.35 * r * Math.sin(a));
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  const hops = rep.run.hops;
  const first = rep.firstHopFrom(t - LONGEST_FLIGHT - LOST_LIFE);
  const last = rep.firstHopFrom(t + 1);
  if (step > 0) {
    ctx.strokeStyle = p.line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = first; k < last; k++) {
      const i = k * 6;
      const arrives = hops[i + 1];
      if (hops[i + 5] && arrives > t - step && arrives <= t && hops[i] < t - step) {
        ctx.moveTo(pos[hops[i + 2]][0], pos[hops[i + 2]][1]);
        ctx.lineTo(pos[hops[i + 3]][0], pos[hops[i + 3]][1]);
      }
    }
    ctx.stroke();
  }

  for (let k = first; k < last; k++) {
    const i = k * 6;
    const sent = hops[i];
    const arrives = hops[i + 1];
    const kind = hops[i + 4];
    let f: number;
    let colour: string;
    if (arrives < 0) {
      if (t > sent + LOST_LIFE) continue;
      f = (0.5 * (t - sent)) / LOST_LIFE;
      colour = p.bad;
    } else {
      const delivered = hops[i + 5] === 1;
      if (t > arrives + (delivered ? 0 : DEAD_LINGER)) continue;
      f = Math.min(1, (t - sent) / Math.max(1, arrives - sent));
      colour = !delivered ? p.bad : kind <= Kind.Vote ? p.rose : kind === Kind.VoteRefused ? p.dim : p.sand;
    }
    const rad = (kind <= Kind.VoteRefused ? 6 : kind === Kind.Append ? 4.5 : 3) * Math.max(scale, 0.6);
    const a = pos[hops[i + 2]];
    const b = pos[hops[i + 3]];
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, rad, 0, 2 * Math.PI);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const mono = 'ui-monospace, Menlo, Consolas, monospace';
  for (let i = 0; i < n; i++) {
    const [x, y] = pos[i];
    ctx.beginPath();
    ctx.arc(x, y, nr, 0, 2 * Math.PI);
    ctx.lineWidth = 2;
    if (s.down[i]) {
      ctx.fillStyle = p.ink;
      ctx.strokeStyle = p.dim;
      ctx.fill();
      ctx.stroke();
      const d = nr * 0.45;
      ctx.beginPath();
      ctx.moveTo(x - d, y - d);
      ctx.lineTo(x + d, y + d);
      ctx.moveTo(x - d, y + d);
      ctx.lineTo(x + d, y - d);
      ctx.lineWidth = 3;
      ctx.stroke();
    } else {
      const lit = s.role[i] === 'leader' ? p.sun : s.role[i] === 'candidate' ? p.rose : null;
      ctx.fillStyle = lit ?? p.ink3;
      ctx.strokeStyle = lit ?? p.line;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = lit ? p.ink : p.text;
      ctx.font = `bold ${Math.round(nr * 0.55)}px ${mono}`;
      ctx.fillText(`n${i}`, x, y - nr * 0.2);
      ctx.fillStyle = lit ? p.ink : p.muted;
      ctx.font = `${Math.round(Math.max(10, nr * 0.34))}px ${mono}`;
      ctx.fillText(`t${s.term[i]}`, x, y + nr * 0.38);
    }

    const below = y >= cy - 1;
    const dir = below ? 1 : -1;
    const ly = y + dir * (nr + 11);
    ctx.font = `12px ${mono}`;
    ctx.fillStyle = s.down[i] ? p.dim : p.text;
    ctx.fillText(s.down[i] ? 'down' : s.role[i], x, ly);
    const v = s.vote[i];
    if (v !== null) {
      ctx.fillStyle = v === 'forgot' ? p.bad : p.muted;
      ctx.fillText(v === 'forgot' ? 'forgot its vote' : `voted n${v}`, x, ly + dir * 15);
    }
  }
}

/** Seed-map colour for a verdict code from `check` in lib.rs, or for a seed not run yet. */
export function verdictColour(code: number | undefined, p: Palette): string {
  return code === undefined ? p.ink : [p.ink3, p.sun, p.coral, p.rose, p.dim][code];
}
