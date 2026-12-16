import {
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  computed,
  effect,
  signal,
  viewChild,
} from '@angular/core';
import { DemoPage } from '../../demo-page';
import { Series, drawArrivals } from './chart';
import { NetworkMap } from './map';
import {
  Comparison,
  FeedInfo,
  FromWorker,
  Hindsight,
  Plan,
  ToWorker,
  clock,
  parseClock,
  readShapes,
} from './trip';

/** Colours for plans 1, 2, 3...; the hindsight rider is drawn dashed in --muted. */
const PLAN_COLOURS = ['--sun', '--rose', '--sand', '--coral', '--ok', '--plum', '--dim'];

function cssColour(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

@Component({
  selector: 'app-missed-it-demo',
  imports: [DemoPage],
  template: `
    <app-demo-page slug="missed-it" [runs]="runs">
      <p>
        Pick where you start and where you're going, on the map or by name. I plan the trip on
        CARTA's published timetable, then ride each plan through the same simulated late buses and
        count how often every change is made.
      </p>

      <div class="ends">
        <button
          [class.on]="target() === 'from'"
          [attr.aria-pressed]="target() === 'from'"
          (click)="target.set('from')"
        >
          <span class="dot"></span><span class="what">From</span>{{ stopName(from()) }}
        </button>
        <button
          [class.on]="target() === 'to'"
          [attr.aria-pressed]="target() === 'to'"
          (click)="target.set('to')"
        >
          <span class="dot dest"></span><span class="what">To</span>{{ stopName(to()) }}
        </button>
      </div>
      <input
        type="text"
        class="search"
        [attr.aria-label]="'Find a stop for ' + target()"
        [placeholder]="
          'Find a stop for ' + (target() === 'from' ? 'From' : 'To') + ': name or number'
        "
        [value]="query()"
        (input)="query.set($any($event.target).value)"
      />
      @if (matches().length) {
        <ul class="matches">
          @for (i of matches(); track i) {
            <li>
              <button (click)="pick(i)">{{ stopName(i) }}</button>
            </li>
          }
        </ul>
      }

      <div class="map">
        <canvas #map role="img" aria-label="Map of CARTA's bus routes; tap near a stop to pick it"></canvas>
        <div class="zoom">
          <button (click)="mapView()?.zoom(1.6)" aria-label="Zoom in">+</button>
          <button (click)="mapView()?.zoom(1 / 1.6)" aria-label="Zoom out">-</button>
          <button (click)="mapView()?.showAll()">all</button>
        </div>
      </div>

      <div class="row controls small">
        <label>
          Day
          <input
            type="date"
            [attr.min]="feed()?.first"
            [attr.max]="feed()?.last"
            [value]="date()"
            (change)="date.set($any($event.target).value)"
          />
        </label>
        <label>
          Leave at
          <input type="time" [value]="atText()" (change)="setAt($any($event.target).value)" />
        </label>
        <label>
          Runs
          <select [value]="samples()" (change)="samples.set(+$any($event.target).value)">
            <option value="500">500</option>
            <option value="2000">2,000</option>
            <option value="5000">5,000</option>
          </select>
        </label>
        <label class="scale">
          Lateness x{{ scale() }}
          <input
            type="range"
            min="0"
            max="2"
            step="0.25"
            [value]="scale()"
            (input)="scale.set(+$any($event.target).value)"
          />
        </label>
        <button class="go" [disabled]="!feed() || from() < 0 || to() < 0" (click)="plan()">
          Plan and ride
        </button>
      </div>
      <p class="small muted" role="status">{{ status() }}</p>

      @if (result(); as r) {
        <h2>The plans</h2>
        <p class="small muted">
          Every distinct plan made with a change buffer of 0 to 10 minutes, ranked by when you'd
          arrive nine times in ten. Tap one to see its legs and put it on top of the map.
        </p>
        <ol class="plans">
          @for (p of r.plans; track $index; let i = $index) {
            <li class="panel" [class.on]="chosen() === i">
              <button class="head" (click)="chosen.set(i)" [attr.aria-expanded]="chosen() === i">
                <span class="swatch" [style.background]="'var(' + colourOf(i) + ')'"></span>
                {{ i + 1 }}. {{ p.title }}
              </button>
              <p class="small">
                On paper {{ p.onPaper }}. Median {{ p.median }}, 90% by {{ p.p90 }}, 99% by
                {{ p.p99 }}. Everything as planned in {{ p.clean }} of runs.
              </p>
              @if (chosen() === i) {
                <ol class="legs small">
                  @for (leg of p.legs; track $index) {
                    <li>
                      @if (leg.walk) {
                        Walk {{ leg.minutes }} min to {{ stopName(leg.to) }}
                      } @else if (leg.stay) {
                        Stay aboard as it becomes route {{ leg.route }} toward {{ leg.headsign }},
                        off at {{ leg.arr }} {{ stopName(leg.stops[leg.stops.length - 1]) }}
                      } @else {
                        <b>{{ leg.dep }}</b> route {{ leg.route }} toward {{ leg.headsign }} from
                        {{ stopName(leg.stops[0]) }}, off at {{ leg.arr }}
                        {{ stopName(leg.stops[leg.stops.length - 1]) }}
                      }
                    </li>
                  }
                </ol>
              } @else {
                <p class="small muted">{{ routesOf(p) }}</p>
              }
              @for (c of p.changes; track $index) {
                <p class="small change">
                  Change {{ $index + 1 }}: {{ c.slack }} min to spare on paper, made in
                  <b [class.bad]="c.share < 0.8">{{ c.made }}</b> of runs.
                </p>
              }
              @if (p.stranded) {
                <p class="small">
                  Stranded after missing the last bus in {{ p.stranded }} of runs.
                </p>
              }
            </li>
          }
        </ol>

        <h2>When you get there</h2>
        <p class="small muted">
          Share of {{ r.plans[0].arrivals.length }} runs that had arrived by each time, in plan
          colours. A triangle marks a plan's arrival on paper. The dashed line is a rider who knows
          every bus's real times in advance.
        </p>
        <canvas #chart class="chart" role="img" aria-label="Arrival time curves, one per plan"></canvas>
        <p class="small">
          @if (hindsight(); as h) {
            Knowing every bus's real times in advance: median {{ h.median }}, 90% by {{ h.p90 }}.
          } @else {
            Now riding as that rider, who replans each run with every bus's real times. This is the
            slow part.
          }
        </p>
        <details class="small">
          <summary>What <code>missed-it plan</code> prints for this trip</summary>
          <pre>{{ r.header }}&#10;&#10;{{ hindsight()?.text ?? r.text }}</pre>
        </details>
      }

      <p class="small muted note">
        What this leaves out: the delays are a model, not observed. In it every bus runs late on its
        own, so there are no bad days, no slow corridors and no bunching. A rider who misses a bus
        replans from the printed timetable only. Walks are straight lines times 1.3, up to 400 m.
      </p>
      <p class="small muted">
        Timetable: CARTA's GTFS feed {{ feed()?.version }} (valid {{ feed()?.first }} to
        {{ feed()?.last }}) from
        <a href="https://github.com/gocarta/gtfs">github.com/gocarta/gtfs</a> at commit 06d176e,
        which CARTA publishes as public domain.
      </p>
    </app-demo-page>
  `,
  styles: `
    .ends {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      margin-top: 16px;
    }
    .ends button {
      text-align: left;
      min-height: 48px;
      font-size: 14px;
      overflow-wrap: anywhere;
    }
    .ends button.on {
      border-color: var(--sun);
      background: var(--ink-2);
    }
    .what {
      display: block;
      font-size: 12px;
      color: var(--muted);
    }
    .dot {
      float: right;
      width: 12px;
      height: 12px;
      border-radius: 50%;
      background: var(--text);
      margin: 3px 0 0 6px;
    }
    .dot.dest {
      background: var(--ok);
    }
    .search {
      width: 100%;
      margin-top: 8px;
      min-height: 42px;
    }
    .matches {
      list-style: none;
      padding: 0;
      margin: 4px 0 0;
      border: 2px solid var(--line);
    }
    .matches button {
      width: 100%;
      text-align: left;
      border: 0;
      box-shadow: none;
      min-height: 40px;
      background: var(--ink-2);
      font-size: 14px;
    }
    .matches li + li button {
      border-top: 1px solid var(--ink-3);
    }
    .map {
      position: relative;
      margin-top: 12px;
    }
    .map canvas {
      display: block;
      width: 100%;
      aspect-ratio: 4 / 3;
      max-height: 70vh;
      background: var(--ink-2);
      border: 2px solid var(--ink-3);
      touch-action: pan-y;
      cursor: crosshair;
    }
    .zoom {
      position: absolute;
      top: 8px;
      right: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .zoom button {
      min-width: 42px;
      min-height: 42px;
      padding: 4px;
    }
    .controls {
      margin: 14px 0 6px;
      align-items: flex-end;
    }
    .controls label {
      display: flex;
      flex-direction: column;
      gap: 2px;
      color: var(--muted);
    }
    .controls input,
    .controls select {
      color: var(--text);
      min-height: 40px;
    }
    .scale {
      min-width: 130px;
    }
    .controls .go {
      min-height: 44px;
    }
    .plans {
      list-style: none;
      padding: 0;
      margin: 0;
    }
    .plans li + li {
      margin-top: 10px;
    }
    .plans li.on {
      border-color: var(--line);
    }
    .head {
      display: block;
      width: 100%;
      text-align: left;
      border: 0;
      box-shadow: none;
      padding: 4px 0;
      min-height: 40px;
      background: none;
      font-family: var(--pixel);
      color: var(--sun);
    }
    .swatch {
      display: inline-block;
      width: 14px;
      height: 6px;
      vertical-align: middle;
      margin-right: 6px;
    }
    .legs {
      padding-left: 20px;
      margin: 0 0 8px;
    }
    .legs li + li {
      margin-top: 4px;
    }
    .change {
      margin: 0;
    }
    .bad {
      color: var(--coral);
    }
    .chart {
      display: block;
      width: 100%;
      height: 240px;
    }
    pre {
      overflow-x: auto;
      background: var(--ink-2);
      padding: 10px;
      font-size: 12px;
    }
    summary {
      cursor: pointer;
      padding: 10px 0;
    }
    .note {
      margin-top: 24px;
    }
  `,
})
export class MissedItDemo implements OnDestroy {
  protected readonly runs =
    "The router, the delay model, the simulated rides and the text report are the missed-it library at commit bf0ee54, compiled to WebAssembly and run in a Web Worker. CARTA's feed was read ahead of time by the library's own loader and packed to 45 kB (wasm/missed-it/examples/pack.rs in this site's repo); in the browser it is unpacked into the same structure and nothing else is precomputed.";

  protected readonly feed = signal<FeedInfo | undefined>(undefined);
  private readonly shapes = signal<[number, number][][]>([]);
  protected readonly from = signal(-1);
  protected readonly to = signal(-1);
  protected readonly target = signal<'from' | 'to'>('from');
  protected readonly query = signal('');
  protected readonly date = signal('2026-12-14');
  protected readonly at = signal(10 * 3600);
  protected readonly samples = signal(2000);
  protected readonly scale = signal(1);
  protected readonly status = signal('Loading the router (250 kB) and the timetable (45 kB).');
  protected readonly result = signal<Comparison | undefined>(undefined);
  protected readonly hindsight = signal<Hindsight | undefined>(undefined);
  protected readonly chosen = signal(0);
  protected readonly mapView = signal<NetworkMap | undefined>(undefined);

  private readonly mapCanvas = viewChild<ElementRef<HTMLCanvasElement>>('map');
  private readonly chartCanvas = viewChild<ElementRef<HTMLCanvasElement>>('chart');

  private worker?: Worker;
  private workerReady = false;
  private latest?: ToWorker;
  private requestId = 0;
  private waitingFor?: number;
  private startedAt = 0;
  private framed?: { result: Comparison; chosen: number };
  private readonly chartResize = new ResizeObserver(() => this.drawChart());

  protected readonly atText = computed(() => clock(this.at()));
  protected readonly matches = computed(() => {
    const q = this.query().trim().toLowerCase();
    const stops = this.feed()?.stops;
    if (!q || !stops) return [];
    const exact = stops.flatMap((s, i) => (s[0] === q || s[1] === q ? [i] : []));
    const named = stops.flatMap((s, i) => (s[2].toLowerCase().includes(q) ? [i] : []));
    return [...new Set([...exact, ...named])].slice(0, 8);
  });

  constructor() {
    this.startWorker();
    afterNextRender(() => {
      const canvas = this.mapCanvas()?.nativeElement;
      if (canvas) this.mapView.set(new NetworkMap(canvas, (stop) => this.pick(stop)));
    });
    effect(() => {
      const map = this.mapView();
      const feed = this.feed();
      const result = this.result();
      const chosen = this.chosen();
      if (!map || !feed) return;
      map.setScene({
        shapes: this.shapes(),
        stops: feed.stops,
        from: this.from(),
        to: this.to(),
        plans: result?.plans ?? [],
        chosen,
        colours: PLAN_COLOURS.map(cssColour),
      });
      if (result && (this.framed?.result !== result || this.framed.chosen !== chosen)) {
        map.frameTrip();
        this.framed = { result, chosen };
      }
    });
    effect(() => {
      const canvas = this.chartCanvas()?.nativeElement;
      this.result();
      this.hindsight();
      if (!canvas) return;
      this.chartResize.disconnect();
      this.chartResize.observe(canvas);
      this.drawChart();
    });
  }

  ngOnDestroy(): void {
    this.worker?.terminate();
    this.mapView()?.destroy();
    this.chartResize.disconnect();
  }

  private startWorker(): void {
    this.worker?.terminate();
    this.workerReady = false;
    const worker = new Worker(new URL('./missed-it.worker', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.receive(data);
    worker.onerror = () => this.status.set('The worker failed to start.');
    this.worker = worker;
  }

  private receive(m: FromWorker): void {
    if (m.kind === 'ready') {
      this.workerReady = true;
      if (this.feed()) {
        if (this.latest && this.latest.id === this.waitingFor)
          this.worker?.postMessage(this.latest);
        return;
      }
      this.feed.set(m.feed);
      this.shapes.set(readShapes(m.shapes));
      const byId = (id: string) => m.feed.stops.findIndex((s) => s[0] === id);
      // The README's example: two plans that both arrive at 10:44 on paper.
      this.from.set(byId('814'));
      this.to.set(byId('2225'));
      this.target.set('to');
      this.plan();
      return;
    }
    if (m.id !== undefined && m.id !== this.waitingFor) return;
    const elapsed = performance.now() - this.startedAt;
    if (m.kind === 'error') {
      this.status.set(m.message);
      this.result.set(undefined);
      this.waitingFor = undefined;
    } else if (m.kind === 'plan') {
      this.result.set(m.plan);
      this.chosen.set(0);
      const n = m.plan.plans.length;
      this.status.set(
        `Found ${n} plan${n === 1 ? '' : 's'} and rode each ${m.plan.plans[0].arrivals.length.toLocaleString('en-US')} times in ${Math.round(elapsed)} ms.`,
      );
    } else {
      this.hindsight.set(m.hindsight);
      this.waitingFor = undefined;
      this.status.set(
        `${this.status()} The rider with hindsight finished at ${(elapsed / 1000).toFixed(1)} s.`,
      );
    }
  }

  protected plan(): void {
    if (this.from() < 0 || this.to() < 0) return;
    const request: ToWorker = {
      id: ++this.requestId,
      date: this.date(),
      from: this.from(),
      to: this.to(),
      at: this.at(),
      samples: this.samples(),
      scale: this.scale(),
    };
    // The hindsight rider takes seconds and cannot be interrupted, so a new question gets a new
    // worker rather than a place in the queue behind it.
    if (this.waitingFor !== undefined) this.startWorker();
    this.waitingFor = request.id;
    this.latest = request;
    this.startedAt = performance.now();
    this.hindsight.set(undefined);
    this.status.set('Planning and riding.');
    if (this.workerReady) this.worker?.postMessage(request);
  }

  protected pick(stop: number): void {
    if (this.target() === 'from') {
      this.from.set(stop);
      this.target.set('to');
    } else {
      this.to.set(stop);
    }
    this.query.set('');
  }

  protected setAt(text: string): void {
    const t = parseClock(text);
    if (t !== undefined) this.at.set(t);
  }

  protected stopName(i: number): string {
    const s = this.feed()?.stops[i];
    return s ? `${s[2]} (${s[0]})` : 'tap the map or search';
  }

  protected colourOf(i: number): string {
    return PLAN_COLOURS[i % PLAN_COLOURS.length];
  }

  protected routesOf(p: Plan): string {
    const routes = p.legs.flatMap((l) =>
      l.walk ? [] : [l.stay ? `stay on as ${l.route}` : `route ${l.route}`],
    );
    const text = routes.join(', then ');
    return text ? `${text[0].toUpperCase()}${text.slice(1)}.` : 'Walk all the way.';
  }

  private drawChart(): void {
    const canvas = this.chartCanvas()?.nativeElement;
    const r = this.result();
    if (!canvas || !r) return;
    const series: Series[] = r.plans.map((p, i) => ({
      arrivals: p.arrivals,
      scheduled: p.scheduled,
      colour: cssColour(this.colourOf(i)),
      dashed: false,
    }));
    const h = this.hindsight();
    if (h) series.push({ arrivals: h.arrivals, colour: cssColour('--muted'), dashed: true });
    drawArrivals(canvas, series);
  }
}
