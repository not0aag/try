import type { Comparison, Line, Pt } from './protocol';

export interface Shown {
  bitmap: ImageBitmap;
  /** Size the library worked at; the comparison's coordinates are in these pixels. */
  width: number;
  height: number;
}

interface Placed {
  x: number;
  y: number;
  /** Canvas pixels per photo pixel. */
  f: number;
  w: number;
  h: number;
}

/** draw.rs draws at most this many match lines; more turn into a blur. */
const MAX_INLIERS = 40;
const MAX_CANDIDATES = 160;
const GAP = 10;

/**
 * Side by side at one height, as `dejaview compare --draw` does, or one above the other when
 * the container is too narrow for that to stay readable. Returns the canvas height too.
 */
export function layout(width: number, photos: [Shown, Shown]): [Placed, Placed, number] {
  const ratio = photos.map((p) => p.width / p.height);
  const h = Math.min(420, (width - 3 * GAP) / (ratio[0] + ratio[1]));
  if (width >= 520 && h >= 150) {
    const a = { x: GAP, y: GAP, f: h / photos[0].height, w: ratio[0] * h, h };
    const b = { x: 2 * GAP + a.w, y: GAP, f: h / photos[1].height, w: ratio[1] * h, h };
    const left = (width - (b.x + b.w + GAP)) / 2;
    a.x += left;
    b.x += left;
    return [a, b, h + 2 * GAP];
  }
  let y = GAP;
  const placed = photos.map((p) => {
    const f = Math.min((width - 2 * GAP) / p.width, (0.85 * width) / p.height);
    const at = { x: (width - f * p.width) / 2, y, f, w: f * p.width, h: f * p.height };
    y += at.h + 2 * GAP;
    return at;
  });
  return [placed[0], placed[1], y - GAP];
}

export interface Layers {
  candidates: boolean;
}

export function drawComparison(
  canvas: HTMLCanvasElement,
  cssWidth: number,
  photos: [Shown, Shown],
  c: Comparison,
  layers: Layers,
): void {
  const [pa, pb, cssHeight] = layout(cssWidth, photos);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  canvas.style.height = `${cssHeight}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(canvas);
  const color = (name: string) => css.getPropertyValue(name).trim();
  ctx.fillStyle = color('--ink');
  ctx.fillRect(0, 0, cssWidth, cssHeight);

  const placed = [pa, pb];
  // Regions and tiles come in pixel-edge coordinates, match ends at pixel centres (draw.rs).
  const edge = (p: Placed, [x, y]: Pt): Pt => [p.x + x * p.f, p.y + y * p.f];
  const centre = (p: Placed, x: number, y: number): Pt => [p.x + (x + 0.5) * p.f, p.y + (y + 0.5) * p.f];
  const polygon = (pts: Pt[]) => {
    pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };

  photos.forEach((photo, i) => {
    const p = placed[i];
    ctx.save();
    ctx.beginPath();
    ctx.rect(p.x, p.y, p.w, p.h);
    ctx.clip();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo.bitmap, p.x, p.y, p.w, p.h);
    const region = c.region[i].map((q) => edge(p, q));
    if (region.length >= 3) {
      ctx.beginPath();
      ctx.rect(p.x, p.y, p.w, p.h);
      polygon(region);
      ctx.fillStyle = color('--ink');
      ctx.globalAlpha = 0.7;
      ctx.fill('evenodd');
      ctx.fillStyle = color('--rose');
      ctx.globalAlpha = 0.45;
      for (const tile of c.differs[i]) {
        ctx.beginPath();
        polygon(tile.map((q) => edge(p, q)));
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      polygon(region);
      ctx.strokeStyle = color('--sun');
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    ctx.restore();
  });

  const ends = (m: Line): [Pt, Pt] => [centre(pa, m[0], m[1]), centre(pb, m[2], m[3])];
  const strokeLines = (lines: Line[], max: number, style: string, width: number, alpha: number) => {
    const step = Math.max(1, Math.ceil(lines.length / max));
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let k = 0; k < lines.length; k += step) {
      const [p, q] = ends(lines[k]);
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  };

  if (layers.candidates) {
    const fitted = new Set(c.inliers.map((m) => m.join()));
    const rejected = c.candidates.filter((m) => !fitted.has(m.join()));
    strokeLines(rejected, MAX_CANDIDATES, color('--bad'), 1, 0.75);
  }
  strokeLines(c.inliers, MAX_INLIERS, color('--ink'), 3.2, 0.7);
  strokeLines(c.inliers, MAX_INLIERS, color('--sand'), 1.4, 0.95);
  ctx.fillStyle = color('--sand');
  const step = Math.max(1, Math.ceil(c.inliers.length / MAX_INLIERS));
  for (let k = 0; k < c.inliers.length; k += step) {
    for (const [x, y] of ends(c.inliers[k])) {
      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
}

/** How many lines of each kind `drawComparison` shows, for the legend. */
export function linesShown(c: Comparison): { inliers: number; rejected: number } {
  const fitted = new Set(c.inliers.map((m) => m.join()));
  const rejected = c.candidates.filter((m) => !fitted.has(m.join())).length;
  const shown = (n: number, max: number) => Math.ceil(n / Math.max(1, Math.ceil(n / max)));
  return { inliers: shown(c.inliers.length, MAX_INLIERS), rejected: shown(rejected, MAX_CANDIDATES) };
}
