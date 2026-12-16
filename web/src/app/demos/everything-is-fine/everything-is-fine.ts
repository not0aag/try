import { Component, DestroyRef, ElementRef, afterNextRender, afterRenderEffect, computed, inject, signal, viewChild } from '@angular/core';
import { DemoPage } from '../../demo-page';
import { Palette, drawCluster, readPalette, verdictColour } from './draw';
import { Bug, FromWorker, Operation, Options, Replay, Run, Shrunk, ToWorker, fmtT } from './replay';

const SWEEP = 1000;
const MAP_COLS = 40;
const NOT_RUN = 255;
const U64_MAX = 2n ** 64n - 1n;
/** How far before a failure the replay starts. */
const LEAD_IN = 500_000;

/** What each planted bug breaks, with failure counts from the table in the repo's README. */
const BUGS: { id: Bug; rule: string }[] = [
  { id: '', rule: 'The Raft as written. A failure here would be a real bug.' },
  {
    id: 'forget-vote',
    rule: 'votedFor lives only in memory, so a node that restarts can vote twice in one term (Raft paper, Figure 2). The README counts 14 failing seeds in 10,000 on three nodes at high chaos, and 1 on five.',
  },
  {
    id: 'stale-read',
    rule: "A leader answers reads from its own copy without checking it hasn't been deposed (section 8). 3,145 of 10,000 seeds fail on three nodes at high chaos.",
  },
  {
    id: 'skip-log-check',
    rule: "Followers accept AppendEntries without checking the previous entry's term (Figure 2). 9,736 of 10,000 seeds fail on three nodes at high chaos.",
  },
  {
    id: 'commit-old-term',
    rule: 'A leader commits an entry from an earlier term once a majority stores it (section 5.4.2). With the no-op it almost never fails; tick "no no-op" to see it.',
  },
];

const SPEEDS = [
  { label: '1/50', rate: 0.02 },
  { label: '1/20', rate: 0.05 },
  { label: '1/5', rate: 0.2 },
  { label: '1x', rate: 1 },
  { label: '5x', rate: 5 },
];

@Component({
  selector: 'app-everything-is-fine-demo',
  imports: [DemoPage],
  template: `
    <app-demo-page slug="everything-is-fine" [runs]="runs">
      <p class="intro">
        Five Raft nodes, three clients and a network that drops, delays and cuts messages, all on
        a fake clock and all decided by one seed. Pick a seed and a planted bug and press Run. The
        same seed gives the same run as the command next to the button.
      </p>

      <section class="panel stack">
        <div class="row">
          <label class="field">Seed
            <input type="text" inputmode="numeric" [value]="seedText()" (input)="seedText.set(value($event))" (keydown.enter)="go()" />
          </label>
          <button type="button" (click)="randomSeed()">Random seed</button>
        </div>
        <div class="row">
          <label class="field">Bug
            <select (change)="setOption('bug', $any(value($event)))">
              @for (b of bugs; track b.id) {
                <option [value]="b.id" [selected]="b.id === options().bug">{{ b.id || 'none' }}</option>
              }
            </select>
          </label>
          <label class="field">Chaos
            <select (change)="setOption('chaos', $any(value($event)))">
              @for (c of chaosLevels; track c) {
                <option [value]="c" [selected]="c === options().chaos">{{ c }}</option>
              }
            </select>
          </label>
          <label class="field">Nodes
            <select (change)="setOption('nodes', +value($event))">
              @for (n of nodeCounts; track n) {
                <option [value]="n" [selected]="n === options().nodes">{{ n }}</option>
              }
            </select>
          </label>
          <label class="field">
            <input type="checkbox" [checked]="options().noNoop" (change)="setOption('noNoop', $any($event.target).checked)" />
            no no-op
          </label>
        </div>
        <p class="small muted">{{ rule() }}</p>
        <div class="row">
          <button type="button" class="go" (click)="go()" [disabled]="!seedOk()">Run</button>
          <code class="small">{{ command() }}</code>
        </div>
        <div class="row small muted">
          Two runs from the README:
          <button type="button" (click)="preset(54159, 'forget-vote', 'high')">two leaders</button>
          <button type="button" (click)="preset(36, 'stale-read', 'medium')">a stale read</button>
        </div>
      </section>

      <section class="panel stack">
        @if (error(); as e) {
          <p class="small error" role="alert">{{ e }}</p>
        }
        @if (shown(); as rep) {
          <p class="verdict" [class.bad]="rep.run.violation" [class.hit]="failed()">{{ verdict(rep.run) }}</p>
          <p class="small muted">
            Seed {{ rep.run.seed }}{{ view() === 'shrunk' ? ', shrunk' : '' }}: {{ rep.run.plan.length }} faults
            planned. {{ summary(rep.run) }}
          </p>
        } @else if (!error()) {
          <p class="muted">Starting the simulator.</p>
        }
        <canvas #stage class="stage" role="img" aria-label="The run replayed: nodes in a ring with messages moving between them"></canvas>
        <div class="row">
          <button type="button" class="go" (click)="play(!playing())" [disabled]="!shown()">{{ playing() ? 'Pause' : 'Play' }}</button>
          <input type="range" min="0" step="1000" [max]="shown()?.run?.end ?? 0" [value]="t()" (input)="jump(+value($event))" aria-label="Simulated time" />
        </div>
        <div class="row small">
          <span class="clock">{{ clock() }}</span>
          @if (loss() !== null) {
            <span class="lossy">dropping {{ loss() }}% of messages</span>
          }
          <label class="field">Speed
            <select (change)="speed.set(+value($event))">
              @for (s of speeds; track s.rate) {
                <option [value]="s.rate" [selected]="s.rate === speed()">{{ s.label }}</option>
              }
            </select>
          </label>
          <button type="button" (click)="jump(0)">From the start</button>
          @if (shown()?.run?.violation) {
            <button type="button" (click)="rewind()">Just before the failure</button>
          }
        </div>
        <ul class="legend small">
          <li><i style="background: var(--sun)"></i>leader</li>
          <li><i style="background: var(--rose)"></i>candidate, votes</li>
          <li><i style="background: var(--sand)"></i>log entries, heartbeats</li>
          <li><i style="background: var(--bad)"></i>lost message, partition</li>
          <li>t2 is term 2</li>
        </ul>
        <ol class="story small">
          @for (line of story(); track line.t + line.text; let last = $last) {
            <li [class]="line.tone" [class.new]="last"><span class="when">{{ fmtT(line.t) }}</span>{{ line.text }}</li>
          }
        </ol>
        @if (shown()?.run?.violation?.ops?.length) {
          @let v = shown()!.run.violation!;
          <div class="wide">
            <p class="small muted">The last {{ v.ops.length }} of the {{ v.total_ops }} operations on that key, as the clients saw them:</p>
            <table class="small">
              <tr><th>client</th><th>operation</th><th>called</th><th>answered</th></tr>
              @for (op of v.ops; track $index) {
                <tr><td>c{{ op.client }}</td><td>{{ opText(op) }}</td><td>{{ fmtT(op.call) }}</td><td>{{ op.ret === null ? 'pending' : fmtT(op.ret) }}</td></tr>
              }
            </table>
          </div>
        }
        <p class="small muted">
          Only messages between nodes are drawn; the clients' requests and answers aren't, though
          the checker reads every one.
        </p>
      </section>

      @if (full()?.run?.violation) {
        <section class="panel stack">
          <h2>The shrunk run</h2>
          @if (shrunk(); as s) {
            <p>
              {{ s.before }} faults cut to {{ s.replay.plan.length }} in {{ s.runs }} reruns. The shrinker
              drops faults and keeps every drop after which the run still fails the same way.
            </p>
            <ol class="plan small">
              @for (f of s.replay.plan; track $index) {
                <li><span class="when">{{ fmtT(f.at) }}</span>{{ f.story }}</li>
              }
            </ol>
            <p class="small">{{ verdict(s.replay) }}</p>
            <div class="row">
              @if (view() === 'full') {
                <button type="button" class="go" (click)="showView('shrunk')">Replay the shrunk run</button>
              } @else {
                <button type="button" (click)="showView('full')">Replay the full run</button>
              }
            </div>
            <div class="wide">
              <img [src]="svgUrl()" alt="Timeline of the shrunk run, one row per node, drawn by the crate's svg module" />
            </div>
          } @else {
            <p class="muted">Shrinking.</p>
          }
        </section>
      }

      <section class="panel stack">
        <h2>A thousand seeds</h2>
        <p class="small muted">
          Runs seeds 0 to 999 with the settings above, one after another in a second worker. Each
          square is a seed; tap one to replay it.
        </p>
        <div class="row">
          <button type="button" class="go" (click)="sweep()">{{ sweeping() ? 'Stop' : 'Run 1,000 seeds' }}</button>
          @if (sweepLabel()) {
            <code class="small">{{ sweepLabel() }}</code>
          }
        </div>
        @if (sweepError(); as e) {
          <p class="small error" role="alert">{{ e }}</p>
        }
        <progress [value]="sweepDone()" [max]="sweepSize" aria-label="Seeds run"></progress>
        <canvas #seedMap class="seedmap" role="img" (click)="pickSeed($event)" aria-label="One square per seed, coloured by what went wrong"></canvas>
        <ul class="legend small">
          <li><i style="background: var(--ink-3)"></i>fine</li>
          <li><i style="background: var(--sun)"></i>two leaders</li>
          <li><i style="background: var(--coral)"></i>logs diverged</li>
          <li><i style="background: var(--rose)"></i>not linearizable</li>
          <li><i style="background: var(--dim)"></i>checker gave up</li>
        </ul>
        @if (sweepDone() > 0) {
          <p>{{ sweepFailed().length }} of {{ sweepDone() }} seeds failed.</p>
          <ul class="failures small">
            @for (f of sweepFailed().slice(0, 10); track f[0]) {
              <li><button type="button" (click)="load(f[0])">seed {{ f[0] }}</button>{{ f[1] }}</li>
            }
          </ul>
        }
      </section>

      <p class="small muted note">
        What this leaves out: <code>fine explore</code> tries 10,000 seeds by default and spreads
        them over every core; here the sweep is 1,000 seeds on one thread. Every run is 20 simulated
        seconds, the command line's default, where the command also takes <code>--seconds</code>.
      </p>
    </app-demo-page>
  `,
  styles: `
    .intro { color: var(--muted); max-width: 680px; }
    section { margin-top: 16px; }
    .field { display: inline-flex; gap: 6px; align-items: center; min-height: 40px; }
    button, select, input[type="text"] { min-height: 40px; }
    input[type="text"] { width: 14em; }
    code { overflow-wrap: anywhere; }
    .stage { display: block; width: 100%; height: 300px; }
    input[type="range"] { flex: 1; min-width: 150px; height: 40px; margin: 0; }
    .clock { font-family: var(--mono); font-size: 16px; min-width: 7ch; }
    .lossy, .error { color: var(--coral); }
    .verdict { font-family: var(--mono); margin: 0; color: var(--ok); }
    .verdict.bad { color: var(--coral); }
    .verdict.hit { border-left: 4px solid var(--bad); padding-left: 10px; }
    .legend { list-style: none; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 2px 16px; color: var(--muted); }
    .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; }
    .story { list-style: none; padding: 0; margin: 0; min-height: 8em; color: var(--muted); }
    .story .new { color: var(--text); }
    .when { font-family: var(--mono); margin-right: 8px; color: var(--dim); }
    .fault .when { color: var(--coral); }
    .leader .when { color: var(--sun); }
    .candidate .when { color: var(--rose); }
    .plan { margin: 0; padding-left: 2.2em; }
    .wide { overflow-x: auto; }
    .wide img { display: block; width: 100%; min-width: 640px; }
    table { border-collapse: collapse; font-family: var(--mono); }
    td, th { padding: 2px 14px 2px 0; text-align: left; white-space: nowrap; }
    th { color: var(--dim); font-weight: normal; }
    progress { width: 100%; accent-color: var(--sun); }
    .seedmap { display: block; width: 100%; cursor: pointer; }
    .failures { list-style: none; padding: 0; margin: 0; }
    .failures li { display: flex; gap: 10px; align-items: center; margin-top: 6px; }
    .failures button { flex: none; }
    .note { margin-top: 24px; }
  `,
})
export class FineDemo {
  protected readonly runs =
    "The simulator, the linearizability checker and the shrinker are the everything-is-fine library at commit 9956336, compiled to WebAssembly and run in Web Workers here. Nothing is computed ahead of time; the timeline picture of the shrunk run is drawn by the crate's own svg module.";
  protected readonly bugs = BUGS;
  protected readonly speeds = SPEEDS;
  protected readonly chaosLevels: Options['chaos'][] = ['low', 'medium', 'high'];
  protected readonly nodeCounts = [3, 5, 7];
  protected readonly sweepSize = SWEEP;
  protected readonly fmtT = fmtT;

  protected readonly seedText = signal('54159');
  protected readonly options = signal<Options>({ nodes: 5, chaos: 'high', bug: 'forget-vote', noNoop: false });
  protected readonly seedOk = computed(() => /^\d{1,20}$/.test(this.seedText()) && BigInt(this.seedText()) <= U64_MAX);
  protected readonly rule = computed(() => BUGS.find((b) => b.id === this.options().bug)?.rule);
  protected readonly command = computed(() => `fine run --seed ${this.seedText()}${flags(this.options())}`);

  protected readonly full = signal<Replay | null>(null);
  protected readonly shrunk = signal<Shrunk | null>(null);
  private readonly shrunkReplay = computed(() => {
    const s = this.shrunk();
    return s && new Replay(s.replay, this.ranWith.bug === 'forget-vote');
  });
  protected readonly view = signal<'full' | 'shrunk'>('full');
  protected readonly shown = computed(() => (this.view() === 'shrunk' ? this.shrunkReplay() : this.full()));
  protected readonly svgUrl = signal('');

  protected readonly t = signal(0);
  protected readonly playing = signal(false);
  protected readonly speed = signal(0.05);
  protected readonly clock = computed(() => `${(this.t() / 1e6).toFixed(4)} s`);
  protected readonly loss = computed(() => this.shown()?.at(this.t()).lossPercent ?? null);
  protected readonly failed = computed(() => {
    const v = this.shown()?.run.violation;
    return v ? this.t() >= v.at : false;
  });
  private readonly storyCount = computed(() => this.shown()?.storyCount(this.t()) ?? 0);
  protected readonly story = computed(() => {
    const n = this.storyCount();
    return this.shown()?.story.slice(Math.max(0, n - 5), n) ?? [];
  });

  protected readonly sweeping = signal(false);
  protected readonly sweepDone = signal(0);
  protected readonly sweepLabel = signal('');
  protected readonly sweepFailed = signal<[number, string][]>([]);
  protected readonly error = signal('');
  protected readonly sweepError = signal('');
  private sweepCodes = new Uint8Array(SWEEP).fill(NOT_RUN);

  private readonly destroyRef = inject(DestroyRef);
  private readonly stage = viewChild.required<ElementRef<HTMLCanvasElement>>('stage');
  private readonly seedMap = viewChild.required<ElementRef<HTMLCanvasElement>>('seedMap');
  private readonly worker = new Worker(new URL('./fine.worker', import.meta.url), { type: 'module' });
  private sweeper: Worker | null = null;
  private ranWith = this.options();
  private runId = 0;
  private palette: Palette | null = null;
  private frame = 0;
  private lastTick = 0;
  /** Simulated microseconds the last frame advanced; 0 after a jump, so no trails are drawn. */
  private lastStep = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => this.received(data);
    this.worker.onerror = () => this.error.set('The simulator failed to start.');
    afterNextRender(() => {
      this.palette = readPalette();
      const resize = new ResizeObserver(() => {
        this.drawStage();
        this.drawSeedMap();
      });
      resize.observe(this.stage().nativeElement);
      this.destroyRef.onDestroy(() => resize.disconnect());
    });
    afterRenderEffect(() => {
      this.t();
      this.shown();
      this.drawStage();
    });
    this.destroyRef.onDestroy(() => {
      cancelAnimationFrame(this.frame);
      this.worker.terminate();
      this.sweeper?.terminate();
      URL.revokeObjectURL(this.svgUrl());
    });
    this.go();
  }

  protected value(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected setOption<K extends keyof Options>(key: K, value: Options[K]): void {
    this.options.update((o) => ({ ...o, [key]: value }));
  }

  protected randomSeed(): void {
    this.load(Math.floor(Math.random() * 1_000_000));
  }

  protected preset(seed: number, bug: Bug, chaos: Options['chaos']): void {
    this.options.set({ nodes: 5, chaos, bug, noNoop: false });
    this.load(seed);
  }

  protected load(seed: number): void {
    this.seedText.set(String(seed));
    this.go();
  }

  protected go(): void {
    if (!this.seedOk()) return;
    this.ranWith = this.options();
    this.error.set('');
    this.shrunk.set(null);
    this.view.set('full');
    this.post(this.worker, { kind: 'run', id: ++this.runId, options: this.ranWith, seed: this.seedText() });
  }

  private post(w: Worker, msg: ToWorker): void {
    w.postMessage(msg);
  }

  private received(msg: FromWorker): void {
    if (msg.kind === 'error' && msg.id === undefined) {
      this.error.set(msg.message);
      return;
    }
    if (msg.kind === 'sweep' || msg.id !== this.runId) return;
    if (msg.kind === 'error') {
      this.error.set(msg.message);
      return;
    }
    if (msg.kind === 'run') {
      this.full.set(new Replay(msg.run, this.ranWith.bug === 'forget-vote'));
      this.rewind();
      this.play(true);
      return;
    }
    URL.revokeObjectURL(this.svgUrl());
    this.svgUrl.set(URL.createObjectURL(new Blob([msg.shrunk.svg], { type: 'image/svg+xml' })));
    this.shrunk.set(msg.shrunk);
  }

  protected showView(view: 'full' | 'shrunk'): void {
    this.view.set(view);
    this.rewind();
    this.play(true);
  }

  /** To just before the failure, or to the start when there is none. */
  protected rewind(): void {
    const v = this.shown()?.run.violation;
    this.jump(v ? Math.max(0, v.at - LEAD_IN) : 0);
  }

  protected jump(t: number): void {
    this.lastStep = 0;
    this.t.set(t);
  }

  protected play(on: boolean): void {
    const end = this.shown()?.run.end ?? 0;
    if (on && this.t() >= end) this.jump(0);
    this.playing.set(on);
    cancelAnimationFrame(this.frame);
    if (!on) return;
    this.lastTick = performance.now();
    const tick = (now: number) => {
      const end = this.shown()?.run.end ?? 0;
      // A tab in the background gets no frames; don't leap seconds ahead when it comes back.
      this.lastStep = Math.min((now - this.lastTick) * 1000 * this.speed(), 100_000);
      this.lastTick = now;
      const t = Math.min(end, this.t() + this.lastStep);
      this.t.set(t);
      if (t >= end) this.playing.set(false);
      else this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private drawStage(): void {
    const rep = this.shown();
    const canvas = this.stage().nativeElement;
    const ctx = fit(canvas, (w) => Math.min(440, Math.max(270, w * 0.8)));
    this.palette ??= readPalette();
    if (ctx && rep) drawCluster(ctx, canvas.clientWidth, canvas.clientHeight, rep, this.t(), this.lastStep, this.palette);
  }

  protected sweep(): void {
    this.sweeper?.terminate();
    this.sweeper = null;
    if (this.sweeping()) {
      this.sweeping.set(false);
      return;
    }
    const o = this.options();
    this.sweepLabel.set(`fine explore --seeds ${SWEEP}${flags(o)}`);
    this.sweepCodes = new Uint8Array(SWEEP).fill(NOT_RUN);
    this.sweepDone.set(0);
    this.sweepFailed.set([]);
    this.sweepError.set('');
    this.sweeping.set(true);
    const w = new Worker(new URL('./fine.worker', import.meta.url), { type: 'module' });
    const stop = (message: string) => {
      this.sweepError.set(message);
      this.sweeping.set(false);
      w.terminate();
      this.sweeper = null;
    };
    w.onerror = () => stop('The sweep failed to start.');
    w.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.kind === 'error') stop(data.message);
      if (data.kind !== 'sweep') return;
      this.sweepCodes.set(data.codes, data.done - data.codes.length);
      this.sweepDone.set(data.done);
      this.sweepFailed.update((f) => [...f, ...data.failed]);
      this.drawSeedMap();
      if (data.done === SWEEP) {
        this.sweeping.set(false);
        w.terminate();
        this.sweeper = null;
      }
    };
    this.sweeper = w;
    this.post(w, { kind: 'sweep', options: o, from: 0, count: SWEEP });
  }

  private drawSeedMap(): void {
    const canvas = this.seedMap().nativeElement;
    const ctx = fit(canvas, (w) => (w * SWEEP) / MAP_COLS / MAP_COLS);
    this.palette ??= readPalette();
    if (!ctx) return;
    const cell = canvas.clientWidth / MAP_COLS;
    const gap = cell > 6 ? 1 : 0;
    for (let i = 0; i < SWEEP; i++) {
      const code = this.sweepCodes[i];
      ctx.fillStyle = verdictColour(code === NOT_RUN ? undefined : code, this.palette);
      ctx.fillRect((i % MAP_COLS) * cell, Math.floor(i / MAP_COLS) * cell, cell - gap, cell - gap);
    }
  }

  protected pickSeed(e: MouseEvent): void {
    const cell = this.seedMap().nativeElement.clientWidth / MAP_COLS;
    const seed = Math.floor(e.offsetY / cell) * MAP_COLS + Math.floor(e.offsetX / cell);
    if (this.sweepCodes[seed] !== NOT_RUN) this.load(seed);
  }

  /** The counters line `fine run` prints. */
  protected summary(run: Run): string {
    const s = run.stats;
    return `${s.committed} entries committed, ${s.completed} of ${s.completed + s.pending} client operations answered, ${s.elections} elections, ${s.dropped} of ${s.messages} messages lost.`;
  }

  protected verdict(run: Run): string {
    if (run.violation) return `Everything is not fine: ${run.violation.text}.`;
    return run.stats.undecided_keys > 0 ? 'Everything is probably fine.' : 'Everything is fine.';
  }

  protected opText(op: Operation): string {
    if (op.write !== null) return `write ${op.write}`;
    if (op.ret === null) return 'read';
    return op.read === null ? 'read (none)' : `read ${op.read}`;
  }
}

/** The `fine` flags for these options, leaving out the defaults. */
function flags(o: Options): string {
  return (
    (o.nodes !== 5 ? ` --nodes ${o.nodes}` : '') +
    (o.bug ? ` --bug ${o.bug}` : '') +
    (o.chaos !== 'medium' ? ` --chaos ${o.chaos}` : '') +
    (o.noNoop ? ' --no-noop' : '')
  );
}

/** Sizes a canvas's backing store to its CSS width (times devicePixelRatio) and a height from that width. */
function fit(canvas: HTMLCanvasElement, height: (w: number) => number): CanvasRenderingContext2D | null {
  const w = canvas.clientWidth;
  if (w === 0) return null;
  const h = Math.round(height(w));
  const dpr = window.devicePixelRatio || 1;
  canvas.style.height = `${h}px`;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}
