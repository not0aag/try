import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DemoPage } from '../../demo-page';
import { assetUrl } from '../../wasm';
import { crosses, frame, lonLat, parseLand, unwrap, xy, type Frame } from './map';
import {
  duration,
  type Answer,
  type Ask,
  type ContactName,
  type Disc,
  type Greatest,
  type Listed,
  type PathRow,
  type Seen,
  type Zone,
} from './sky';

interface Place {
  lat: number;
  lon: number;
  label: string;
}

const MONTREAL: Place = { lat: 45.5, lon: -73.57, label: 'Montreal' };
const FIRST_DATE = '2024-04-08';
const MONTHS =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
/** render.rs LEVELS: magnitude contours, lighter for shallower. */
const LEVEL_COLOURS: Record<string, string> = {
  '0.2': '#f6d7a7',
  '0.4': '#f2b366',
  '0.6': '#e98b2a',
  '0.8': '#c8611a',
};
const SHIFTS = [-360, 0, 360];

@Component({
  selector: 'app-umbra-demo',
  imports: [DemoPage],
  template: `
    <app-demo-page slug="umbra" [runs]="runs">
      <p class="muted">
        Umbra works out solar eclipses from NASA JPL's DE421 ephemeris. Here the library runs in
        this tab on the 1 MB slice of that file the repo tests with, which covers 2017 to 2030. Pick
        an eclipse, then tap the map or type a place.
      </p>

      <h2>Eclipses, 2017 to 2030</h2>
      @if (eclipses().length) {
        <p class="small muted">
          {{ eclipses().length }} found in {{ listMs() }} ms by umbra's search, in this tab.
        </p>
        <div class="list">
          @for (e of eclipses(); track e.greatest.ut) {
            <button
              [class.on]="day(e.greatest) === date()"
              [attr.aria-pressed]="day(e.greatest) === date()"
              (click)="pick(day(e.greatest))"
            >
              <span class="d">{{ day(e.greatest) }}</span>&nbsp;<span
                class="k"
                [class]="e.greatest.kind"
                >{{ e.greatest.kind }}</span
              >
              <span class="n"
                >γ {{ signed(e.greatest.gamma) }} · mag {{ e.greatest.magnitude.toFixed(4) }}</span
              >
            </button>
          }
        </div>
      } @else if (!error()) {
        <p class="small muted">Loading the ephemeris and searching it.</p>
      }

      @if (greatest(); as g) {
        <h2>{{ title(g) }}</h2>
        <p class="small muted">{{ about(g) }}</p>
      }
      <div class="map" #mapBox>
        <canvas
          #map
          role="img"
          [hidden]="!zone()"
          (click)="tap($event)"
          aria-label="Map of the eclipse; tap a place to see it from there"
        ></canvas>
        @if (!zone() && !error()) {
          <p class="wait small muted">Working out where the eclipse can be seen.</p>
        }
      </div>
      @if (zone(); as z) {
        <p class="legend small muted">
          @if (path().length) {
            White band: path of {{ phase(greatest()) }}.
          }
          Lines: deepest eclipse seen with the Sun up,
          @for (l of z.levels; track l.level) {
            <span [style.color]="colour(l.level)">{{ l.level }}</span>
          }
          of the Sun's width ({{ zoneMs() }} ms on a 2° grid). Land: Natural Earth.
        </p>
      }

      <div class="row place">
        <label
          >lat
          <input
            type="number"
            step="0.01"
            inputmode="decimal"
            [value]="place().lat.toFixed(2)"
            #lat
        /></label>
        <label
          >lon
          <input
            type="number"
            step="0.01"
            inputmode="decimal"
            [value]="place().lon.toFixed(2)"
            #lon
        /></label>
        <button class="go" (click)="typed(lat.value, lon.value)">Show</button>
        <button (click)="locate()" [disabled]="locating()">Use my location</button>
        <button (click)="zoom()" [disabled]="!zone()">
          {{ zoomedAt() ? 'Whole eclipse' : 'Zoom to place' }}
        </button>
      </div>
      @if (error()) {
        <p class="bad small">{{ error() }}</p>
      }

      <section class="panel result">
        <h3>{{ where() }}</h3>
        @if (seen(); as s) {
          @if (s.local; as l) {
            <p>{{ verdict() }}</p>
            <table class="small">
              <tr>
                <th></th>
                <th>UT</th>
                <th>Sun alt</th>
                <th>az</th>
              </tr>
              @for (r of contacts(); track r.key) {
                <tr [class.dim]="r.contact.sun_altitude_deg < 0">
                  <td>{{ r.name }}</td>
                  <td>{{ r.contact.ut.slice(11, 21) }}</td>
                  <td>{{ r.contact.sun_altitude_deg.toFixed(1) }}°</td>
                  <td>{{ r.contact.sun_azimuth_deg.toFixed(1) }}°</td>
                </tr>
              }
            </table>
            @if (l.max.sun_altitude_deg < 0) {
              <p class="small muted">
                The Sun is below the horizon at maximum, so the rows in grey can't be seen from
                here.
              </p>
            }
            <div class="sky">
              <canvas #sun role="img" aria-label="The Sun and Moon from this place"></canvas>
              <div>
                @if (disc(); as d) {
                  <p class="small">
                    {{ d.clock }} UT<br />{{ hiddenShare(d.hidden) }} of the Sun hidden<br />
                    Sun {{ d.altitude.toFixed(1) }}°
                    {{ d.altitude < 0 ? 'below the horizon' : 'up' }}
                  </p>
                }
                <div class="row jumps">
                  @for (r of contacts(); track r.key) {
                    <button (click)="jump(r.key)">{{ r.short }}</button>
                  }
                </div>
              </div>
            </div>
            <input
              type="range"
              [min]="span()[0]"
              [max]="span()[1]"
              step="any"
              [value]="t()"
              (input)="scrub($any($event.target).value)"
              aria-label="Time"
            />
            <p class="small muted">
              Celestial north up and west to the right, as you'd see it facing the Sun.
            </p>
          } @else {
            <p>None of this eclipse reaches here. Tap inside the lines on the map.</p>
          }
          <details class="small">
            <summary>
              As <code>{{ command() }}</code> prints it
            </summary>
            <pre>{{ s.text }}</pre>
          </details>
        } @else if (!error()) {
          <p class="small muted">Working.</p>
        }
      </section>

      <p class="small muted">
        What this leaves out: the Moon is a smooth ball, as in NASA's tables, so contact times can
        be 1 to 3 seconds off, and there is no refraction, so near sunrise or sunset they can be off
        by a few minutes. Every place is at sea level, and ΔT for future dates is the Espenak and
        Meeus forecast.
      </p>
    </app-demo-page>
  `,
  styles: `
    .list {
      display: grid;
      gap: 6px;
      grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
      max-height: 236px;
      overflow-y: auto;
      padding: 2px;
    }
    .list button {
      text-align: left;
      padding: 4px 8px;
      min-height: 44px;
      box-shadow: none;
    }
    .list button.on {
      border-color: var(--sun);
      background: var(--ink-2);
    }
    .d {
      font-family: var(--mono);
      font-size: 14px;
    }
    .k {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .k.total {
      color: var(--sun);
    }
    .k.annular {
      color: var(--coral);
    }
    .k.hybrid {
      color: var(--rose);
    }
    .k.partial {
      color: var(--dim);
    }
    .n {
      display: block;
      font-family: var(--mono);
      font-size: 12px;
      color: var(--muted);
    }
    .map {
      position: relative;
      margin-top: 8px;
      min-height: 120px;
      background: var(--ink);
      border: 2px solid var(--ink-3);
    }
    .map canvas {
      display: block;
      width: 100%;
      cursor: crosshair;
      touch-action: manipulation;
    }
    .map canvas[hidden] {
      display: none;
    }
    .wait {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      margin: 0;
    }
    .legend {
      margin-top: 6px;
    }
    .legend span {
      margin-right: 0.4em;
    }
    .place {
      margin: 10px 0;
    }
    .place label {
      font-size: 14px;
      color: var(--muted);
    }
    .place input {
      width: 96px;
    }
    .place button {
      min-height: 40px;
    }
    .bad {
      color: var(--coral);
    }
    .result {
      margin-top: 12px;
    }
    .result h3 {
      margin-top: 0;
    }
    table {
      border-collapse: collapse;
      width: 100%;
      max-width: 480px;
      font-family: var(--mono);
    }
    th {
      text-align: left;
      font-weight: normal;
      color: var(--dim);
    }
    td,
    th {
      padding: 3px 6px 3px 0;
    }
    td:first-child {
      font-family: system-ui, sans-serif;
    }
    tr.dim td {
      color: var(--dim);
    }
    .sky {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
      align-items: center;
      margin: 12px 0 6px;
    }
    .sky canvas {
      width: 150px;
      height: 150px;
    }
    .jumps button {
      padding: 4px 10px;
      min-height: 40px;
      min-width: 44px;
    }
    pre {
      overflow-x: auto;
      background: var(--ink);
      padding: 8px;
      margin: 6px 0 0;
    }
    details {
      margin-top: 10px;
    }
    summary {
      cursor: pointer;
      padding: 10px 0;
    }
  `,
})
export class UmbraDemo {
  protected readonly runs =
    'The umbra library at commit 9c7d39c, compiled to WebAssembly, runs in a Web Worker on the ' +
    "repo's own tests/data/de421-2017-2030.bsp: the eclipse search, the path, the contours and " +
    'every place you pick are computed in this tab, and nothing is precomputed. The text the ' +
    "command line would print comes from the CLI's formatting code, copied into the wasm wrapper.";

  protected readonly eclipses = signal<Listed[]>([]);
  protected readonly listMs = signal(0);
  protected readonly date = signal(FIRST_DATE);
  protected readonly greatest = signal<Greatest | null>(null);
  protected readonly path = signal<PathRow[]>([]);
  protected readonly zone = signal<Zone | null>(null);
  protected readonly zoneMs = signal(0);
  protected readonly place = signal<Place>(MONTREAL);
  protected readonly seen = signal<Seen | null>(null);
  protected readonly disc = signal<Disc | null>(null);
  protected readonly t = signal(0);
  protected readonly error = signal('');
  protected readonly locating = signal(false);
  private readonly land = signal<[number, number][][]>([]);
  private readonly mapWidth = signal(0);
  /** Centre of the close-up map, or null for the window `umbra map` would draw. */
  protected readonly zoomedAt = signal<Place | null>(null);
  /** Until someone picks a place, each eclipse after the first is shown from where it is greatest. */
  private placeChosen = false;
  private discBusy = false;
  private discNext: number | null = null;
  private zoneAsked = '';

  private readonly mapBox = viewChild.required<ElementRef<HTMLElement>>('mapBox');
  private readonly mapCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('map');
  private readonly sunCanvas = viewChild<ElementRef<HTMLCanvasElement>>('sun');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly worker = new Worker(new URL('./umbra.worker', import.meta.url), {
    type: 'module',
  });

  private readonly frame = computed<Frame | null>(() => {
    const z = this.zone();
    const w = this.mapWidth();
    const at = this.zoomedAt();
    if (!z || !w) return null;
    if (!at) return frame(z.window, w);
    const halfLon = 12 / Math.max(Math.cos(at.lat * (Math.PI / 180)), 0.3);
    const lat = Math.max(-77, Math.min(77, at.lat));
    return frame([at.lon - halfLon, at.lon + halfLon, lat - 8, lat + 8], w);
  });

  protected readonly where = computed(() => {
    const p = this.place();
    const at = `${Math.abs(p.lat).toFixed(2)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(2)}° ${p.lon < 0 ? 'W' : 'E'}`;
    return p.label ? `${at}, ${p.label}` : at;
  });

  protected readonly command = computed(
    () =>
      `umbra where ${this.date()} --lat ${this.place().lat.toFixed(2)} --lon ${this.place().lon.toFixed(2)}`,
  );

  protected readonly contacts = computed(() => {
    const l = this.seen()?.local;
    if (!l) return [];
    const phase = l.kind === 'annular' ? 'Annularity' : 'Totality';
    const rows: { key: ContactName; name: string; short: string }[] = [
      { key: 'c1', name: 'Partial begins (C1)', short: 'C1' },
      { key: 'c2', name: `${phase} begins (C2)`, short: 'C2' },
      { key: 'max', name: 'Maximum', short: 'max' },
      { key: 'c3', name: `${phase} ends (C3)`, short: 'C3' },
      { key: 'c4', name: 'Partial ends (C4)', short: 'C4' },
    ];
    return rows.flatMap((r) => {
      const contact = l[r.key];
      return contact ? [{ ...r, contact }] : [];
    });
  });

  protected readonly verdict = computed(() => {
    const l = this.seen()?.local;
    if (!l) return '';
    const head = `${capital(l.kind)} eclipse here: magnitude ${l.magnitude.toFixed(3)}, ${(l.obscuration * 100).toFixed(1)}% of the Sun covered`;
    const phase = l.kind === 'annular' ? 'annularity' : 'totality';
    return l.central_duration_s === null
      ? `${head}.`
      : `${head}, ${duration(l.central_duration_s)} of ${phase}.`;
  });

  /** Slider range in hours from the elements' reference time: C1 to C4. */
  protected readonly span = computed<[number, number]>(() => {
    const h = this.seen()?.hours;
    const max = h?.max ?? 0;
    return [h?.c1 ?? max - 4, h?.c4 ?? max + 4];
  });

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Answer>) => this.answer(data);
    this.worker.onerror = () => this.error.set('The eclipse worker failed to start.');
    fetch(assetUrl('umbra/land.txt'))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      })
      .then((text) => this.land.set(parseLand(text)))
      .catch(() => this.error.set('The coastlines did not load, so the map has no land on it.'));

    const resize = new ResizeObserver(([entry]) => this.mapWidth.set(entry.contentRect.width));
    afterNextRender(() => resize.observe(this.mapBox().nativeElement));
    afterRenderEffect(() => this.drawMap());
    afterRenderEffect(() => this.drawSun());
    inject(DestroyRef).onDestroy(() => {
      resize.disconnect();
      this.worker.terminate();
    });
  }

  private ask(a: Ask) {
    this.worker.postMessage(a);
  }

  private answer(a: Answer) {
    if (a.kind === 'error') {
      this.discBusy = false;
      this.error.set(a.message);
      return;
    }
    if (a.kind === 'list') {
      this.eclipses.set(a.eclipses);
      this.listMs.set(Math.round(a.ms));
      this.pick(FIRST_DATE);
      return;
    }
    if (a.kind === 'disc') {
      this.discBusy = false;
      const next = this.discNext;
      this.discNext = null;
      if (next !== null) this.askDisc(next);
    }
    if (a.date !== this.date()) return;
    const here = this.place();
    switch (a.kind) {
      case 'pick':
        this.greatest.set(a.greatest);
        this.path.set(a.path);
        if (!this.placeChosen && a.date !== FIRST_DATE) {
          const p = a.greatest.place;
          if (p)
            this.place.set({
              lat: round2(p.lat),
              lon: round2(p.lon),
              label: 'where the eclipse is greatest',
            });
          else this.place.update((q) => ({ ...q, label: '' }));
          this.askWhere();
        }
        break;
      case 'zone':
        this.zone.set(a.zone);
        this.zoneMs.set(Math.round(a.ms));
        break;
      case 'where': {
        if (a.lat !== here.lat || a.lon !== here.lon) return;
        this.seen.set(a.seen);
        const max = a.seen.hours?.max;
        if (max !== undefined && max !== null) this.scrub(max);
        // The contours take most of a second, so they wait until this place's answer is out.
        if (this.zoneAsked !== a.date) {
          this.zoneAsked = a.date;
          this.ask({ kind: 'zone', date: a.date });
        }
        break;
      }
      case 'disc':
        if (a.lat === here.lat && a.lon === here.lon) this.disc.set(a.disc);
        break;
    }
  }

  protected pick(date: string) {
    this.date.set(date);
    this.greatest.set(null);
    this.path.set([]);
    this.zone.set(null);
    this.seen.set(null);
    this.disc.set(null);
    this.error.set('');
    this.zoneAsked = '';
    if (!this.placeChosen && date === FIRST_DATE) this.place.set(MONTREAL);
    this.ask({ kind: 'pick', date });
    if (this.placeChosen || date === FIRST_DATE) this.askWhere();
  }

  private askWhere() {
    const { lat, lon } = this.place();
    this.seen.set(null);
    this.disc.set(null);
    this.ask({ kind: 'where', date: this.date(), lat, lon });
  }

  private choose(lat: number, lon: number, label: string) {
    this.placeChosen = true;
    this.error.set('');
    this.place.set({ lat: round2(lat), lon: round2(lon), label });
    this.askWhere();
  }

  protected typed(latText: string, lonText: string) {
    const lat = Number(latText);
    const lon = Number(lonText);
    if (!latText || !lonText || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) {
      this.error.set('Latitude goes from -90 to 90 and longitude from -180 to 180, west negative.');
      return;
    }
    this.choose(lat, lon, '');
  }

  protected locate() {
    if (!navigator.geolocation) {
      this.error.set('This browser has no location service.');
      return;
    }
    this.locating.set(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        this.locating.set(false);
        this.choose(pos.coords.latitude, pos.coords.longitude, 'your location');
      },
      (e) => {
        this.locating.set(false);
        this.error.set(`No location: ${e.message || 'permission denied'}.`);
      },
      { timeout: 15000, maximumAge: 600000 },
    );
  }

  protected zoom() {
    this.zoomedAt.set(this.zoomedAt() ? null : this.place());
  }

  protected tap(e: MouseEvent) {
    const f = this.frame();
    if (!f) return;
    const box = this.mapCanvas().nativeElement.getBoundingClientRect();
    const [lon, lat] = lonLat(f, e.clientX - box.left, e.clientY - box.top);
    this.choose(lat, lon, '');
  }

  protected scrub(value: number | string) {
    const t = Number(value);
    this.t.set(t);
    this.askDisc(t);
  }

  protected jump(key: ContactName) {
    const h = this.seen()?.hours?.[key];
    if (h !== null && h !== undefined) this.scrub(h);
  }

  private askDisc(t: number) {
    if (this.discBusy) {
      this.discNext = t;
      return;
    }
    this.discBusy = true;
    const { lat, lon } = this.place();
    this.ask({ kind: 'disc', date: this.date(), lat, lon, t });
  }

  protected day(g: Greatest): string {
    return g.ut.slice(0, 10);
  }

  protected signed(v: number): string {
    return (v < 0 ? '' : '+') + v.toFixed(4);
  }

  protected colour(level: number): string {
    return LEVEL_COLOURS[level.toFixed(1)];
  }

  protected phase(g: Greatest | null): string {
    return g?.kind === 'annular' ? 'annularity' : 'totality';
  }

  protected title(g: Greatest): string {
    const [y, m, d] = this.day(g).split('-').map(Number);
    return `${capital(g.kind)} eclipse of ${d} ${MONTHS[m - 1]} ${y}`;
  }

  protected about(g: Greatest): string {
    const head = `Greatest eclipse at ${g.ut.slice(11, 21)} UT, γ ${this.signed(g.gamma)}, magnitude ${g.magnitude.toFixed(4)}`;
    if (g.duration_s === null) {
      return g.kind === 'partial'
        ? `${head}. The Moon's full shadow misses the Earth, so there is no path.`
        : `${head}.`;
    }
    const phase = g.magnitude >= 1 ? 'totality' : 'annularity';
    const width = g.width_km === null ? '' : `, in a path ${Math.round(g.width_km)} km wide`;
    return `${head}: ${duration(g.duration_s)} of ${phase} there${width}.`;
  }

  protected hiddenShare(hidden: number): string {
    const share = hidden * 100;
    return share < 1 || (share > 99 && share < 100)
      ? `${share.toFixed(1)}%`
      : `${share.toFixed(0)}%`;
  }

  private css(name: string): string {
    return getComputedStyle(this.host.nativeElement).getPropertyValue(name).trim();
  }

  private drawMap() {
    const f = this.frame();
    const z = this.zone();
    const land = this.land();
    const path = this.path();
    const g = this.greatest();
    const place = this.place();
    if (!f || !z) return;
    const canvas = this.mapCanvas().nativeElement;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(f.width * dpr);
    canvas.height = Math.round(f.height * dpr);
    canvas.style.height = `${f.height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = this.css('--ink');
    ctx.fillRect(0, 0, f.width, f.height);

    ctx.strokeStyle = this.css('--ink-2');
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let lon = Math.ceil(f.lonMin / 15) * 15; lon <= f.lonMax; lon += 15) {
      const [x] = xy(f, lon, 0);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, f.height);
    }
    for (let lat = Math.ceil(f.latMin / 15) * 15; lat <= f.latMax; lat += 15) {
      const [, y] = xy(f, f.lonMin, lat);
      ctx.moveTo(0, y);
      ctx.lineTo(f.width, y);
    }
    ctx.stroke();

    ctx.fillStyle = this.css('--ink-3');
    ctx.strokeStyle = this.css('--line');
    ctx.lineWidth = 0.6;
    for (const ring of land) {
      const lons = ring.map((p) => p[0]);
      const lo = Math.min(...lons);
      const hi = Math.max(...lons);
      for (const off of SHIFTS) {
        if (hi + off < f.lonMin || lo + off > f.lonMax) continue;
        ctx.beginPath();
        ring.forEach(([lon, lat], k) => {
          const [x, y] = xy(f, lon + off, lat);
          if (k) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        });
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.lineWidth = 1.3;
    for (const { level, segments } of z.levels) {
      ctx.strokeStyle = this.colour(level);
      ctx.beginPath();
      for (const [lon1, lat1, lon2, lat2] of segments) {
        const [[a, b], [c, d]] = unwrap(f, [
          [lon1, lat1],
          [lon2, lat2],
        ]);
        for (const shift of SHIFTS) {
          ctx.moveTo(...xy(f, a + shift, b));
          ctx.lineTo(...xy(f, c + shift, d));
        }
      }
      ctx.stroke();
    }

    const lonLats = (pts: ([number, number] | null)[]) =>
      pts.flatMap((p) => (p ? [[p[1], p[0]] as [number, number]] : []));
    const north = lonLats(path.map((r) => r.north));
    const south = lonLats(path.map((r) => r.south));
    const central = lonLats(path.map((r) => r.central));
    const trace = (pts: [number, number][], fill: boolean) => {
      const flat = unwrap(f, pts);
      for (const shift of SHIFTS) {
        ctx.beginPath();
        flat.forEach(([lon, lat], k) => {
          const [x, y] = xy(f, lon + shift, lat);
          if (k) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        });
        if (fill) ctx.fill();
        else ctx.stroke();
      }
    };
    // Like render.rs, the band is left out where a limit crosses 180 degrees.
    if (
      north.length > 1 &&
      south.length > 1 &&
      !crosses(north.map((p) => p[0])) &&
      !crosses(south.map((p) => p[0]))
    ) {
      ctx.fillStyle = 'rgba(255, 244, 230, 0.3)';
      trace([...north, ...[...south].reverse()], true);
    }
    ctx.strokeStyle = this.css('--text');
    ctx.lineWidth = 1;
    trace(north, false);
    trace(south, false);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    trace(central, false);
    ctx.setLineDash([]);

    const mark = (lon: number, lat: number, colour: string, r: number) => {
      const [[l]] = unwrap(f, [[lon, lat]]);
      const [x, y] = xy(f, l, lat);
      ctx.strokeStyle = colour;
      ctx.fillStyle = colour;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, 2 * Math.PI);
      ctx.fill();
    };
    if (g?.place) mark(g.place.lon, g.place.lat, this.css('--ok'), 6);
    mark(place.lon, place.lat, this.css('--rose'), 9);
  }

  private drawSun() {
    const d = this.disc();
    const canvas = this.sunCanvas()?.nativeElement;
    if (!canvas || !d) return;
    const size = 150;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const sky = this.css('--ink-2');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, size, size);
    const r = 46;
    const c = size / 2;
    const scale = r / d.sun;
    ctx.globalAlpha = d.altitude < 0 ? 0.35 : 1;
    ctx.fillStyle = this.css('--sun');
    ctx.beginPath();
    ctx.arc(c, c, r, 0, 2 * Math.PI);
    ctx.fill();
    // East is to the left on the sky, so the Moon's eastward offset u is drawn leftward.
    ctx.fillStyle = sky;
    ctx.strokeStyle = this.css('--line');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(c - d.u * scale, c - d.v * scale, d.moon * scale, 0, 2 * Math.PI);
    ctx.fill();
    ctx.stroke();
    if (d.hidden >= 1) {
      ctx.strokeStyle = this.css('--dim');
      ctx.beginPath();
      ctx.arc(c, c, r, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

function capital(word: string): string {
  return word[0].toUpperCase() + word.slice(1);
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
