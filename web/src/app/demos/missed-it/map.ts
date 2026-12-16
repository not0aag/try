import type { Plan, StopRow } from './trip';

export interface MapScene {
  shapes: [number, number][][];
  stops: StopRow[];
  from: number;
  to: number;
  plans: Plan[];
  chosen: number;
  colours: string[];
}

interface View {
  /** Centre, in projected units (degrees of latitude). */
  cx: number;
  cy: number;
  /** Pixels per projected unit. */
  scale: number;
}

const TAP_SLOP = 8;
const TAP_RADIUS = 22;

/**
 * The network on a canvas: route shapes in grey, stops as dots, and the plans on top. Drag to
 * pan and the buttons or the wheel to zoom; a tap picks the nearest stop. On touch the canvas
 * only takes over scrolling while zoomed in, so the page still scrolls past the whole network.
 */
export class NetworkMap {
  private scene?: MapScene;
  private view: View = { cx: 0, cy: 0, scale: 1 };
  /** The whole network: west, east, north, south edges in projected units. */
  private box: [number, number, number, number] = [0, 1, 0, 1];
  private cosLat = 1;
  private width = 0;
  private height = 0;
  private drag?: { x: number; y: number; cx: number; cy: number; moved: boolean };
  private readonly resize = new ResizeObserver(() => this.fitCanvas());

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onTap: (stop: number) => void,
  ) {
    this.resize.observe(canvas);
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.drag = { x: e.offsetX, y: e.offsetY, cx: this.view.cx, cy: this.view.cy, moved: false };
    });
    canvas.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const dx = e.offsetX - d.x;
      const dy = e.offsetY - d.y;
      if (!d.moved && Math.hypot(dx, dy) < TAP_SLOP) return;
      d.moved = true;
      this.view.cx = d.cx - dx / this.view.scale;
      this.view.cy = d.cy - dy / this.view.scale;
      this.draw();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (this.drag && !this.drag.moved) this.tap(e.offsetX, e.offsetY);
      this.drag = undefined;
    });
    canvas.addEventListener('pointercancel', () => (this.drag = undefined));
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoomAt(Math.exp(-e.deltaY / 300), e.offsetX, e.offsetY);
      },
      { passive: false },
    );
  }

  destroy(): void {
    this.resize.disconnect();
  }

  setScene(scene: MapScene): void {
    const first = !this.scene;
    this.scene = scene;
    if (first) {
      const lats = scene.stops.map((s) => s[3]);
      this.cosLat = Math.cos((((Math.min(...lats) + Math.max(...lats)) / 2) * Math.PI) / 180);
      this.box = this.bounds(
        scene.stops.map((s) => [s[4], s[3]]),
        0.01,
      );
      this.view = this.fit(this.box);
    }
    this.draw();
  }

  zoom(factor: number): void {
    this.zoomAt(factor, this.width / 2, this.height / 2);
  }

  showAll(): void {
    this.view = this.fit(this.box);
    this.draw();
  }

  private get homeScale(): number {
    return this.fit(this.box).scale;
  }

  /** Frames the stops of the chosen plan, or the origin and destination. */
  frameTrip(): void {
    const s = this.scene;
    if (!s) return;
    const ids = new Set([s.from, s.to]);
    for (const leg of s.plans[s.chosen]?.legs ?? []) {
      if (leg.walk) ids.add(leg.from).add(leg.to);
      else leg.stops.forEach((x) => ids.add(x));
    }
    const v = this.fit(
      this.bounds(
        [...ids].map((i) => [s.stops[i][4], s.stops[i][3]]),
        0.004,
      ),
    );
    this.view = v.scale < this.homeScale ? this.fit(this.box) : v;
    this.draw();
  }

  private bounds(lonLat: [number, number][], pad: number): [number, number, number, number] {
    const xs = lonLat.map((p) => p[0] * this.cosLat);
    const ys = lonLat.map((p) => -p[1]);
    return [
      Math.min(...xs) - pad,
      Math.max(...xs) + pad,
      Math.min(...ys) - pad,
      Math.max(...ys) + pad,
    ];
  }

  private fit([x0, x1, y0, y1]: [number, number, number, number]): View {
    const scale = Math.min(this.width / (x1 - x0), this.height / (y1 - y0));
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, scale: scale > 0 ? scale : 1 };
  }

  private zoomAt(factor: number, px: number, py: number): void {
    const v = this.view;
    const home = this.homeScale;
    const next = Math.min(Math.max(v.scale * factor, home * 0.8), home * 40);
    const wx = v.cx + (px - this.width / 2) / v.scale;
    const wy = v.cy + (py - this.height / 2) / v.scale;
    v.cx = wx - (px - this.width / 2) / next;
    v.cy = wy - (py - this.height / 2) / next;
    v.scale = next;
    this.draw();
  }

  private project(lon: number, lat: number): [number, number] {
    const v = this.view;
    return [
      (lon * this.cosLat - v.cx) * v.scale + this.width / 2,
      (-lat - v.cy) * v.scale + this.height / 2,
    ];
  }

  private tap(px: number, py: number): void {
    const s = this.scene;
    if (!s) return;
    let best = -1;
    let bestD = TAP_RADIUS;
    s.stops.forEach((st, i) => {
      const [x, y] = this.project(st[4], st[3]);
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) [best, bestD] = [i, d];
    });
    if (best >= 0) this.onTap(best);
  }

  private fitCanvas(): void {
    const r = this.canvas.getBoundingClientRect();
    if (r.width === 0) return;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    const zoom = this.width > 0 ? this.view.scale / this.homeScale : 1;
    [this.width, this.height] = [r.width, r.height];
    this.view.scale = this.homeScale * zoom;
    if (zoom === 1) this.view = this.fit(this.box);
    this.draw();
  }

  draw(): void {
    const s = this.scene;
    const ctx = this.canvas.getContext('2d');
    if (!s || !ctx || this.width === 0) return;
    const css = getComputedStyle(this.canvas);
    const colour = (name: string) => css.getPropertyValue(name).trim();
    const dpr = this.canvas.width / this.width;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    this.canvas.style.touchAction = this.view.scale > this.homeScale * 1.05 ? 'none' : 'pan-y';

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = colour('--line');
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const line of s.shapes) {
      line.forEach(([lon, lat], i) => {
        const [x, y] = this.project(lon, lat);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
    }
    ctx.stroke();

    const r = Math.min(3, Math.max(1.5, this.view.scale / this.homeScale / 2));
    ctx.fillStyle = colour('--dim');
    for (const st of s.stops) {
      const [x, y] = this.project(st[4], st[3]);
      if (x < -4 || y < -4 || x > this.width + 4 || y > this.height + 4) continue;
      ctx.fillRect(x - r / 2, y - r / 2, r, r);
    }

    const order = s.plans.map((_, i) => i).filter((i) => i !== s.chosen);
    if (s.plans[s.chosen]) order.push(s.chosen);
    for (const i of order) {
      const chosen = i === s.chosen;
      ctx.globalAlpha = chosen ? 1 : 0.55;
      ctx.strokeStyle = s.colours[i % s.colours.length];
      for (const leg of s.plans[i].legs) {
        const ids = leg.walk ? [leg.from, leg.to] : leg.stops;
        ctx.lineWidth = leg.walk ? 2.5 : chosen ? 4 : 2.5;
        ctx.setLineDash(leg.walk ? [1, 5] : []);
        ctx.beginPath();
        ids.forEach((id, k) => {
          const [x, y] = this.project(s.stops[id][4], s.stops[id][3]);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    const ends: [number, string][] = [
      [s.from, colour('--text')],
      [s.to, colour('--ok')],
    ];
    for (const [id, c] of ends) {
      if (id < 0) continue;
      const [x, y] = this.project(s.stops[id][4], s.stops[id][3]);
      ctx.fillStyle = c;
      ctx.strokeStyle = colour('--ink');
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
  }
}
