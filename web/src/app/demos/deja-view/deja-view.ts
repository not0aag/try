import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DemoPage } from '../../demo-page';
import { assetUrl } from '../../wasm';
import { makeCopy } from './copy';
import { drawComparison, linesShown, Shown } from './draw';
import type { Comparison, PhotoFacts, WorkerReply } from './protocol';

interface Sample {
  label: string;
  first: string;
  second: string;
  note: string;
}

/**
 * Copies made by the repo's benchmark, `cargo run --release --example bench` at cf0492c, from
 * the scikit-image photos in data/photos (CC0 or public domain, see data/photos/SOURCES.md).
 * The *-screenshot and *-caption files were saved again as JPEG quality 90 to keep them small.
 */
const SAMPLES: Sample[] = [
  {
    label: 'Crop, turn, mirror, re-save',
    first: 'coffee-edited.png',
    second: 'coffee.jpg',
    note: 'The benchmark cut out 36% of the coffee photo, turned it 5 degrees, mirrored it, shrank it to 60% and saved it at JPEG quality 40.',
  },
  {
    label: 'A 9% crop',
    first: 'cameraman-crop.png',
    second: 'cameraman.jpg',
    note: 'A square around the camera, 9% of the photo.',
  },
  {
    label: 'Inside a screenshot',
    first: 'rocket-screenshot.jpg',
    second: 'rocket.jpg',
    note: 'The rocket photo pasted into a drawn window with a title bar and a sidebar.',
  },
  {
    label: 'Caption and logo',
    first: 'chelsea-caption.jpg',
    second: 'chelsea.jpg',
    note: 'A striped caption bar along the bottom and a logo in the corner.',
  },
  {
    label: 'Two photos, one caption',
    first: 'astronaut-caption.jpg',
    second: 'cameraman-caption.jpg',
    note: 'Different photos with the same caption bar and logo. The corners in the caption agree on one move, so only the pixel check can turn this down.',
  },
];

const KEEP_BITMAPS = 10;
const ORIGINALS = ['coffee.jpg', 'chelsea.jpg', 'rocket.jpg', 'cameraman.jpg'];

interface Picked {
  key: string;
  name: string;
  blob: Blob;
}

interface Result {
  comparison: Comparison;
  facts: [PhotoFacts, PhotoFacts];
  compareMs: number;
  names: [string, string];
  shown: [Shown, Shown];
}

type Mode = 'samples' | 'files' | 'copy';

const pct = (x: number) => `${Math.round(100 * x)}%`;

/** Long file names would swamp the library's sentence. */
function shortName(name: string): string {
  if (name.length <= 28) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : '';
  return `${name.slice(0, 24 - ext.length)}...${ext}`;
}

function picked(file: File): Picked {
  return { key: `file:${file.name}:${file.size}:${file.lastModified}`, name: shortName(file.name), blob: file };
}

@Component({
  selector: 'app-deja-view-demo',
  imports: [DemoPage],
  template: `
    <app-demo-page slug="deja-view" [runs]="runs">
      <p class="intro">
        Pick a pair. The library finds up to 1000 corners in each photo, matches them, looks for one
        resize, turn and shift that most matches agree on, then checks that the pixels agree too.
        A perceptual hash, the usual tool, compares whole frames and misses most of these.
      </p>

      <div class="row tabs">
        @for (t of tabs; track t.mode) {
          <button [attr.aria-pressed]="mode() === t.mode" (click)="mode.set(t.mode)">
            {{ t.label }}
          </button>
        }
      </div>

      <section class="panel stack controls">
        @switch (mode()) {
          @case ('samples') {
            <div class="row">
              @for (s of samples; track s.first) {
                <button [class.on]="s === sample()" (click)="runSample(s)">{{ s.label }}</button>
              }
            </div>
            <p class="small muted">{{ sample().note }}</p>
          }
          @case ('files') {
            <p class="small muted">
              Pick a photo and something made from it: a crop, a screenshot, an edited copy. They are
              read in this tab and not sent anywhere.
            </p>
            <div class="row">
              @for (i of [0, 1]; track i) {
                <label class="pick" [class.on]="files()[i]">
                  {{ files()[i]?.name ?? (i === 0 ? 'First photo' : 'Second photo') }}
                  <input type="file" accept="image/*" (change)="pickFile(i, $event)" />
                </label>
              }
              <button class="go" [disabled]="!files()[0] || !files()[1]" (click)="runFiles()">
                Compare
              </button>
            </div>
          }
          @case ('copy') {
            <p class="small muted">
              Your browser cuts, turns and re-saves a copy of a photo, then the library looks for it.
            </p>
            <div class="row">
              @for (o of originals; track o) {
                <button [class.on]="copySource() === o" (click)="copySource.set(o)">{{ o }}</button>
              }
              <label class="pick" [class.on]="copyFromFile()">
                {{ copyFromFile() ? $any(copySource()).name : 'Your photo' }}
                <input type="file" accept="image/*" (change)="pickCopySource($event)" />
              </label>
            </div>
            <div class="sliders">
              <label>Keep {{ pct(area()) }} of the area
                <input type="range" min="0.03" max="1" step="0.01" [value]="area()"
                  (input)="area.set(+$any($event.target).value)" /></label>
              <label>Turn {{ abs(degrees()) }} degrees {{ degrees() < 0 ? 'right' : 'left' }}
                <input type="range" min="-180" max="180" step="1" [value]="degrees()"
                  (input)="degrees.set(+$any($event.target).value)" /></label>
              <label>JPEG quality {{ round(quality() * 100) }}
                <input type="range" min="0.05" max="0.95" step="0.05" [value]="quality()"
                  (input)="quality.set(+$any($event.target).value)" /></label>
              <label class="check"><input type="checkbox" [checked]="mirror()"
                  (change)="mirror.set($any($event.target).checked)" /> Mirror it</label>
            </div>
            <button class="go" (click)="runCopy()">Make the copy and compare</button>
          }
        }
      </section>

      <p class="status small" role="status">
        @if (error(); as e) {
          <span class="bad">{{ e }}</span>
        } @else if (stage(); as s) {
          <span class="working">{{ s }}</span>
        }
      </p>

      <div #wrap class="figure" [class.stale]="stage()">
        <canvas #canvas role="img" [attr.aria-label]="result()?.comparison?.sentence ?? ''"></canvas>
      </div>

      @if (result(); as r) {
        <div class="legend small">
          <span><i class="sw sand"></i>{{ r.comparison.inliers.length }} matches that fit one move{{ shown().inliers < r.comparison.inliers.length ? ', ' + shown().inliers + ' drawn' : '' }}</span>
          <label class="check"><input type="checkbox" [checked]="showRejected()"
            (change)="showRejected.set($any($event.target).checked)" />
            <i class="sw bad"></i>{{ rejectedCount() }} that do not{{ shown().rejected < rejectedCount() ? ', ' + shown().rejected + ' drawn' : '' }}</label>
          @if (r.comparison.region[0].length) {
            <span><i class="sw sun"></i>{{ r.comparison.found ? 'shared part' : 'where the rejected move puts it' }}</span>
          }
          @if (r.comparison.differs[0].length) {
            <span><i class="sw rose"></i>pixels differ</span>
          }
        </div>

        <section class="panel stack result">
          <p class="verdict" [class.yes]="r.comparison.found">{{ verdict() }}</p>
          <p><code>{{ r.comparison.sentence }}</code></p>
          <dl class="facts small">
            <dt>Corners</dt>
            <dd>{{ cornerLine() }}</dd>
            <dt>Pixel check</dt>
            <dd>{{ pixelLine() }}</dd>
            <dt>Hashes</dt>
            <dd>{{ hashLine() }}</dd>
          </dl>
          <table class="small">
            <tr><th></th><th>worked at</th><th>corners</th><th>time</th></tr>
            @for (f of r.facts; track $index) {
              <tr>
                <td>{{ r.names[$index] }}</td>
                <td>{{ f.width }} x {{ f.height }}{{ f.originalWidth !== f.width ? ' (from ' + f.originalWidth + ')' : '' }}</td>
                <td>{{ f.corners }}</td>
                <td>{{ f.ms ? round(f.ms) + ' ms' : 'kept' }}</td>
              </tr>
            }
            <tr><td>matching</td><td></td><td></td><td>{{ round(r.compareMs) }} ms</td></tr>
          </table>
        </section>
      }

      <p class="small muted">
        What this leaves out: the folder scan. With many photos, a BK-tree over the hashes and shared
        corner buckets choose which pairs to compare at all; with two photos the pair goes straight
        to the close check, as in <code>dejaview compare</code>. A photo of a screen taken at an
        angle needs a perspective transform, which the library does not fit. Photos longer than 2400
        px are shrunk to that before the library sees them, to fit in a phone's memory.
      </p>
    </app-demo-page>
  `,
  styles: `
    .intro { max-width: 680px; }
    .tabs { margin: 16px 0 0; gap: 0; }
    .tabs button { box-shadow: none; border-bottom: 0; }
    .tabs button[aria-pressed='true'] { background: var(--ink-2); color: var(--sun); border-color: var(--ink-3); }
    button, .pick { min-height: 42px; }
    button.on, .pick.on { border-color: var(--sun); color: var(--sun); }
    .pick {
      position: relative; display: inline-flex; align-items: center; padding: 6px 14px;
      background: var(--ink-3); border: 2px solid var(--line); cursor: pointer; max-width: 100%;
      overflow: hidden; white-space: nowrap;
    }
    .pick:focus-within { outline: 2px solid var(--ok); outline-offset: 2px; }
    .pick input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .sliders { display: grid; gap: 10px 20px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
    .sliders label { display: block; font-size: 14px; color: var(--muted); }
    .check { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; cursor: pointer; }
    .status { min-height: 1.6em; margin: 12px 0 6px; }
    .working { color: var(--sun); }
    .working::after {
      content: ''; display: inline-block; width: 8px; height: 8px; margin-left: 8px;
      background: var(--sun); animation: blink 0.8s steps(2) infinite;
    }
    @keyframes blink { 50% { opacity: 0; } }
    .bad { color: var(--coral); }
    .figure { background: var(--ink); border: 2px solid var(--ink-3); min-height: 120px; }
    .figure.stale canvas { opacity: 0.5; }
    canvas { display: block; width: 100%; height: 0; }
    .legend { display: flex; flex-wrap: wrap; gap: 0 18px; align-items: center; margin: 6px 0 14px; color: var(--muted); }
    .sw { display: inline-block; width: 16px; height: 4px; margin-right: 6px; vertical-align: middle; }
    .sw.sand { background: var(--sand); }
    .sw.bad { background: var(--bad); }
    .sw.sun { background: var(--sun); height: 3px; }
    .sw.rose { background: var(--rose); height: 10px; opacity: 0.7; }
    .verdict { font-family: var(--pixel); font-size: 18px; color: var(--coral); margin: 0; }
    .verdict.yes { color: var(--ok); }
    .result code { white-space: normal; overflow-wrap: anywhere; }
    .facts { display: grid; grid-template-columns: 7em minmax(0, 1fr); gap: 6px 12px; margin: 0; }
    .facts dt { color: var(--muted); }
    .facts dd { margin: 0; }
    table { border-collapse: collapse; width: 100%; }
    th { font-weight: normal; color: var(--muted); text-align: left; }
    td, th { padding: 3px 8px 3px 0; overflow-wrap: anywhere; }
    @media (max-width: 420px) {
      .facts { grid-template-columns: 1fr; gap: 0; }
      .facts dd { margin-bottom: 8px; }
    }
  `,
})
export class DejaViewDemo {
  protected readonly runs =
    'The deja-view library at commit cf0492c, compiled to WebAssembly, decodes both photos, ' +
    'finds their corners and runs scan::compare (the call behind dejaview compare) in a Web ' +
    "Worker in this tab. The sample copies were made ahead of time by the repo's benchmark " +
    '(cargo run --release --example bench), the screenshot and caption ones saved again as JPEG ' +
    'quality 90 to keep them small; "Make a copy" edits with your browser\'s canvas.';
  protected readonly samples = SAMPLES;
  protected readonly originals = ORIGINALS;
  protected readonly tabs: { mode: Mode; label: string }[] = [
    { mode: 'samples', label: 'Samples' },
    { mode: 'files', label: 'Your photos' },
    { mode: 'copy', label: 'Make a copy' },
  ];
  protected readonly pct = pct;
  protected readonly round = Math.round;
  protected readonly abs = Math.abs;

  protected readonly mode = signal<Mode>('samples');
  protected readonly sample = signal(SAMPLES[0]);
  protected readonly files = signal<[Picked | null, Picked | null]>([null, null]);
  /** A sample's file name, or a photo of the visitor's. */
  protected readonly copySource = signal<string | Picked>('coffee.jpg');
  protected readonly copyFromFile = computed(() => typeof this.copySource() !== 'string');
  protected readonly area = signal(0.3);
  protected readonly degrees = signal(12);
  protected readonly quality = signal(0.4);
  protected readonly mirror = signal(true);

  protected readonly stage = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly result = signal<Result | null>(null);
  protected readonly showRejected = signal(true);
  private readonly width = signal(0);

  private readonly wrap = viewChild.required<ElementRef<HTMLDivElement>>('wrap');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly destroyRef = inject(DestroyRef);
  private readonly worker = new Worker(new URL('./deja-view.worker', import.meta.url), { type: 'module' });
  private readonly bitmaps = new Map<string, ImageBitmap>();
  private lastId = 0;
  private copies = 0;
  private pending: { names: [string, string]; bitmaps: [ImageBitmap, ImageBitmap] } | null = null;

  protected readonly shown = computed(() => {
    const r = this.result();
    return r ? linesShown(r.comparison) : { inliers: 0, rejected: 0 };
  });
  protected readonly rejectedCount = computed(() => {
    const c = this.result()?.comparison;
    return c ? c.candidates.length - c.inliers.length : 0;
  });

  protected readonly verdict = computed(() => {
    const c = this.result()?.comparison;
    if (!c) return '';
    if (c.found) return c.byCorners ? 'Copy found' : 'Copy found by the hashes';
    return c.rejected ? 'Not a copy: the pixels disagree' : 'Not a copy';
  });

  protected readonly cornerLine = computed(() => {
    const c = this.result()?.comparison;
    if (!c) return '';
    if (c.found && !c.byCorners) {
      return 'No move fitted enough corners; the whole-frame hashes and the pixel check backed the pair.';
    }
    if (!c.found && !c.rejected) {
      return `${c.candidates.length} matches passed the ratio test, but no single move fits ${c.minInliers} of them.`;
    }
    const mirrored = c.mirrored ? ' (with the first photo mirrored)' : '';
    return `${c.inliers.length} of ${c.candidates.length} matches fit one move${mirrored}. It needs ${c.minInliers}.`;
  });

  protected readonly pixelLine = computed(() => {
    const c = this.result()?.comparison;
    if (!c) return '';
    if (!c.found && !c.rejected) return 'Not reached.';
    if (c.agreement === null) return 'Too little texture in the shared part to check.';
    const corners = c.cornerShare === null ? '' : `, and ${pct(c.cornerShare)} of the corners in it matched`;
    return (
      `${pct(c.agreement)} of the textured tiles in the shared part agree${corners}. ` +
      `A pair needs ${pct(c.minAgreement)}, and ${pct(c.strongAgreement)} unless ` +
      `${pct(c.minCornerShare)} of the corners match.`
    );
  });

  protected readonly hashLine = computed(() => {
    const c = this.result()?.comparison;
    if (!c) return '';
    const h = c.hashes;
    const near = Math.min(h.phash, h.phashMirrored) <= h.radius;
    const alone = c.found
      ? near ? 'would have found this pair too' : 'would have missed this pair'
      : near ? 'would have paired these' : 'also says no';
    return (
      `pHash differs by ${h.phash} of 64 bits (${h.phashMirrored} against the mirror image), ` +
      `dHash by ${h.dhash}. A whole-frame copy is within ${h.radius}, so the hash alone ${alone}.`
    );
  });

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => this.reply(data);
    this.worker.onerror = () => this.fail(new Error('The photo worker failed to start.'));
    this.destroyRef.onDestroy(() => {
      this.worker.terminate();
      this.bitmaps.forEach((b) => b.close());
    });
    afterNextRender(() => {
      const el = this.wrap().nativeElement;
      const observer = new ResizeObserver(() => this.width.set(el.clientWidth));
      observer.observe(el);
      this.destroyRef.onDestroy(() => observer.disconnect());
      this.runSample(SAMPLES[0]);
    });
    effect(() => {
      const r = this.result();
      const width = this.width();
      if (!r || !width) return;
      drawComparison(this.canvas().nativeElement, width, r.shown, r.comparison, {
        candidates: this.showRejected(),
      });
    });
  }

  protected async runSample(s: Sample): Promise<void> {
    this.sample.set(s);
    try {
      this.run(await Promise.all([this.fetchSample(s.first), this.fetchSample(s.second)]));
    } catch (e) {
      this.fail(e);
    }
  }

  protected pickFile(i: number, event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const next = this.files().slice() as [Picked | null, Picked | null];
    next[i] = picked(file);
    this.files.set(next);
  }

  protected runFiles(): void {
    const [a, b] = this.files();
    if (a && b) this.run([a, b]);
  }

  protected pickCopySource(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (file) this.copySource.set(picked(file));
  }

  protected async runCopy(): Promise<void> {
    try {
      const from = this.copySource();
      const source = typeof from === 'string' ? await this.fetchSample(from) : from;
      const copy = await makeCopy(await this.bitmap(source), {
        area: this.area(),
        degrees: this.degrees(),
        mirror: this.mirror(),
        quality: this.quality(),
      });
      this.run([{ key: `copy:${++this.copies}`, name: 'copy', blob: copy }, source]);
    } catch (e) {
      this.fail(e);
    }
  }

  private async fetchSample(file: string): Promise<Picked> {
    const response = await fetch(assetUrl(`deja-view/${file}`));
    if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status}).`);
    return { key: `sample:${file}`, name: file, blob: await response.blob() };
  }

  /** The photo as the browser shows it, kept for drawing; EXIF orientation is applied, as in the library. */
  private async bitmap(p: Picked): Promise<ImageBitmap> {
    const old = this.bitmaps.get(p.key);
    if (old) {
      this.bitmaps.delete(p.key);
      this.bitmaps.set(p.key, old);
      return old;
    }
    let b: ImageBitmap;
    try {
      b = await createImageBitmap(p.blob);
    } catch {
      throw new Error(`This browser cannot open ${p.name}.`);
    }
    this.bitmaps.set(p.key, b);
    const inUse = new Set([...(this.result()?.shown.map((s) => s.bitmap) ?? []), ...(this.pending?.bitmaps ?? [])]);
    for (const [key, kept] of this.bitmaps) {
      if (this.bitmaps.size <= KEEP_BITMAPS) break;
      if (inUse.has(kept)) continue;
      kept.close();
      this.bitmaps.delete(key);
    }
    return b;
  }

  private async run(pair: [Picked, Picked]): Promise<void> {
    const id = ++this.lastId;
    this.error.set(null);
    this.stage.set('Reading the photos');
    try {
      const [bytes, bitmaps] = await Promise.all([
        Promise.all(pair.map((p) => p.blob.arrayBuffer())),
        Promise.all(pair.map((p) => this.bitmap(p))),
      ]);
      if (id !== this.lastId) return;
      const names: [string, string] = [pair[0].name, pair[1].name];
      this.pending = { names, bitmaps: [bitmaps[0], bitmaps[1]] };
      this.worker.postMessage(
        { id, photos: pair.map((p, i) => ({ key: p.key, name: names[i], bytes: bytes[i] })) },
        bytes,
      );
    } catch (e) {
      if (id === this.lastId) this.fail(e);
    }
  }

  private reply(data: WorkerReply): void {
    if (data.id !== this.lastId || !this.pending) return;
    if ('stage' in data) {
      this.stage.set(data.stage);
    } else if ('error' in data) {
      this.fail(new Error(`Could not read that photo: ${data.error}`));
    } else {
      const { names, bitmaps } = this.pending;
      const shown = data.facts.map((f, i) => ({ bitmap: bitmaps[i], width: f.width, height: f.height }));
      this.result.set({
        comparison: data.comparison,
        facts: data.facts,
        compareMs: data.compareMs,
        names,
        shown: [shown[0], shown[1]],
      });
      this.stage.set(null);
    }
  }

  private fail(e: unknown): void {
    this.error.set(e instanceof Error ? e.message : String(e));
    this.stage.set(null);
  }
}
