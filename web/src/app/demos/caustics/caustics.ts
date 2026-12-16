import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DemoPage } from '../../demo-page';
import { assetUrl } from '../../wasm';
import type { Designed, Reply, Request, Screen } from './protocol';
import { lightPixels, paint, reliefPixels } from './render';

/** Side of the drawing pad in pixels; the library resamples it to the grid. */
const PAD = 256;
/** Side of the slab, as in lens::Setup::default(). */
const SLAB_MM = 100;
/** How much the relief exaggerates slopes; the README's 3D view uses about 15. */
const EXAGGERATE = 15;
/** Pen width on the pad, in pad pixels. */
const BRUSH = 14;

@Component({
  selector: 'app-caustics-demo',
  imports: [DemoPage],
  template: `
    <app-demo-page slug="caustics" [runs]="runs">
      <p class="intro">
        Draw something bright on the black square, type a word, or start from Saturn. The solver
        designs a 10 cm slab of acrylic whose top surface throws that picture onto a wall, and a ray
        tracer checks the surface by sending rays through it.
      </p>
      <div class="layout">
        <section class="panel stack">
          <canvas
            #pad
            class="pad"
            [width]="padSide"
            [height]="padSide"
            aria-label="Drawing pad: draw in white on black"
            (pointerdown)="penDown($event)"
            (pointermove)="penMove($event)"
            (pointerup)="pen = null"
            (pointercancel)="pen = null"
          ></canvas>
          <div class="row">
            <button (click)="preset('saturn.png')">Saturn</button>
            <button (click)="preset('qr.png')">QR code</button>
            <label class="upload">
              Photo<input type="file" accept="image/*" (change)="upload($event)" />
            </label>
            <button (click)="clear()">Clear</button>
          </div>
          <div class="row">
            <input
              #word
              type="text"
              maxlength="10"
              placeholder="a word"
              aria-label="Word to write on the pad"
              (keydown.enter)="write(word.value)"
            />
            <button (click)="write(word.value)">Write</button>
          </div>
          <div class="row">
            <label class="small">
              Grid
              <select (change)="grid.set(+$any($event.target).value)">
                @for (g of grids; track g) {
                  <option [value]="g" [selected]="g === grid()">{{ g }} by {{ g }}</option>
                }
              </select>
            </label>
            <label class="small">
              Designed for a wall at
              <select [disabled]="!!busy()" (change)="setThrow(+$any($event.target).value)">
                @for (t of throws; track t) {
                  <option [value]="t" [selected]="t === throwMm()">{{ t / 10 }} cm</option>
                }
              </select>
            </label>
          </div>
          <button class="go" [disabled]="!!busy()" (click)="solve()">Design the slab</button>
          <p class="small muted status" aria-live="polite">
            @if (problem(); as e) {
              <span class="error">{{ e }}</span>
            } @else {
              {{ busy() ?? timings() }}
            }
          </p>
        </section>

        <div class="results">
          <figure>
            <canvas #target></canvas>
            <figcaption class="small muted">
              What the slab is designed for: the picture plus 5% light everywhere, blurred by one
              cell, as the command does it.
            </figcaption>
          </figure>
          <figure>
            <canvas #relief></canvas>
            <figcaption class="small muted">
              @if (design(); as d) {
                The top surface, coloured by how sharply it curves inward (that gathers light), lit
                with slopes exaggerated {{ exaggerate }} times. {{ thickness() }} mm thick, steepest
                tilt {{ d.steepest.toFixed(1) }} degrees.
              }
            </figcaption>
          </figure>
          <figure>
            <canvas #screen></canvas>
            <div class="row light" role="group" aria-label="Light source">
              <button [class.on]="!sun()" (click)="sun.set(false)">Point of light</button>
              <button [class.on]="sun()" (click)="sun.set(true)">Sunlight</button>
            </div>
            <label class="small">
              Wall {{ screenCm() }} cm from the slab
              <input
                type="range"
                min="0.02"
                max="1.5"
                step="0.02"
                [value]="screenShare()"
                (input)="screenShare.set(+$any($event.target).value)"
              />
            </label>
            <figcaption class="small muted">{{ screenNote() }}</figcaption>
          </figure>
        </div>
      </div>
      @if (design(); as d) {
        <p class="small muted">
          Transport took {{ d.steps }} ascent steps and left {{ (100 * d.misplaced).toFixed(2) }}%
          of the light in the wrong place. The slopes Snell's law asks for are
          {{ (100 * d.curl).toFixed(2) }}% away from the gradient of any one surface.
          <button class="stl" (click)="downloadStl()">Download STL</button>
        </p>
      }
      <p class="small muted">
        What this leaves out: one wavelength, no light lost to reflection, and a coarser grid than
        the command's 256 by 256, so the pictures are softer. The command also spreads the work over
        every core; here it runs on one.
      </p>
      <p class="small muted">
        At 128 by 128 the numbers match the command to every digit it prints. At other sizes
        WebAssembly's exp and pow can differ from the native ones in the last bit, the solver may
        stop a few steps earlier or later, and SSIM moves in the third decimal.
      </p>
    </app-demo-page>
  `,
  styles: `
    .intro {
      max-width: 680px;
    }
    .layout {
      display: grid;
      gap: 16px;
      grid-template-columns: minmax(0, 340px) minmax(0, 1fr);
      align-items: start;
    }
    @media (max-width: 760px) {
      .layout {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    .pad {
      display: block;
      width: 100%;
      aspect-ratio: 1;
      background: #000;
      touch-action: none;
      cursor: crosshair;
    }
    .row button,
    .upload,
    select,
    input[type='text'] {
      min-height: 40px;
    }
    input[type='text'] {
      flex: 1;
      min-width: 0;
    }
    .upload {
      display: inline-flex;
      align-items: center;
      padding: 6px 14px;
      cursor: pointer;
      background: var(--ink-3);
      border: 2px solid var(--line);
      box-shadow: 2px 2px 0 var(--ink);
    }
    .upload:focus-within {
      outline: 2px solid var(--ok);
      outline-offset: 2px;
    }
    .upload input {
      position: absolute;
      opacity: 0;
      width: 1px;
      height: 1px;
    }
    button.go {
      width: 100%;
      min-height: 44px;
    }
    .status {
      min-height: 3em;
      margin: 0;
    }
    .error {
      color: var(--coral);
    }
    .results {
      display: grid;
      gap: 16px;
      grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    }
    figure {
      margin: 0;
    }
    figure canvas {
      display: block;
      width: 100%;
      aspect-ratio: 1;
      background: #000;
    }
    figcaption {
      margin-top: 6px;
    }
    .light {
      margin: 8px 0;
      gap: 6px;
    }
    .light button {
      flex: 1;
      padding: 6px 8px;
    }
    .light button.on {
      border-color: var(--sun);
      color: var(--sun);
    }
    .stl {
      margin-left: 6px;
      min-height: 40px;
    }
  `,
})
export class CausticsDemo {
  protected readonly runs =
    'The caustics library at commit e28f01a runs in your browser as WebAssembly, in a Web ' +
    'Worker: optimal transport, the surface, the ray tracer, SSIM and the STL writer. The ' +
    "Saturn picture was drawn by the repo's own example (cargo run --release --example " +
    'saturn -- saturn.png 256) and the QR code is its docs/qr/target.png.';
  protected readonly padSide = PAD;
  protected readonly exaggerate = EXAGGERATE;
  protected readonly grids = [64, 96, 128, 160];
  protected readonly throws = [250, 500, 1000];

  protected readonly grid = signal(128);
  protected readonly throwMm = signal(1000);
  protected readonly screenShare = signal(1);
  protected readonly sun = signal(false);
  protected readonly busy = signal<string | null>('Loading the solver');
  protected readonly design = signal<Designed | null>(null);
  protected readonly screen = signal<Screen | null>(null);
  /** The last thing that went wrong, shown in place of the timings until the next solve. */
  protected readonly problem = signal('');
  private readonly solveMs = signal(0);

  protected readonly screenCm = computed(() =>
    Math.round((this.throwMm() * this.screenShare()) / 10),
  );
  protected readonly thickness = computed(() => {
    const h = this.design()?.heights ?? [];
    return `${Math.min(...h).toFixed(2)} to ${Math.max(...h).toFixed(2)}`;
  });
  protected readonly timings = computed(() => {
    if (!this.design()) return '';
    const designed = `Designed in ${(this.solveMs() / 1000).toFixed(1)} s.`;
    const f = this.screen();
    return f ? `${designed} This trace took ${(f.ms / 1000).toFixed(1)} s.` : designed;
  });
  protected readonly screenNote = computed(() => {
    const f = this.screen();
    const d = this.design();
    if (!f || !d) return '';
    const note =
      `SSIM ${f.ssim.toFixed(3)} against the design. ` +
      `${(100 * f.landed).toFixed(1)}% of the light lands in the square.`;
    if (!this.sun() || this.screenShare() !== 1) return note;
    return `${note} The design itself, blurred by the Sun's disc, scores ${d.sunLimit.toFixed(3)}: that much blur is the Sun's.`;
  });

  private readonly padCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('pad');
  private readonly targetCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('target');
  private readonly reliefCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('relief');
  private readonly screenCanvas = viewChild.required<ElementRef<HTMLCanvasElement>>('screen');

  private readonly worker = new Worker(new URL('./caustics.worker', import.meta.url), {
    type: 'module',
  });
  private readonly replies = new Map<number, (r: Reply) => void>();
  private nextId = 0;
  /** Bumped by every new surface, so a trace of an older one is dropped. */
  private surface = 0;
  private readonly screens = new Map<string, Screen>();
  private tracing = false;
  protected pen: { x: number; y: number } | null = null;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Reply & { id: number }>) => {
      this.replies.get(data.id)?.(data);
      this.replies.delete(data.id);
    };
    this.worker.onerror = () => this.stopped('The solver failed to start.');
    inject(DestroyRef).onDestroy(() => this.worker.terminate());

    effect(() => {
      const d = this.design();
      if (!d) return;
      const n = Math.sqrt(d.target.length);
      paint(this.targetCanvas().nativeElement, lightPixels(d.target, Math.max(...d.target)), n);
      paint(this.reliefCanvas().nativeElement, reliefPixels(d.heights, n, SLAB_MM, EXAGGERATE), n);
    });
    effect(() => {
      const f = this.screen();
      const d = this.design();
      if (!f || !d) return;
      const n = Math.sqrt(f.image.length);
      paint(this.screenCanvas().nativeElement, lightPixels(f.image, Math.max(...d.target)), n);
    });
    effect(() => {
      this.screenShare();
      this.sun();
      untracked(() => this.refreshScreen());
    });

    afterNextRender(async () => {
      if (await this.preset('saturn.png')) await this.solve();
    });
  }

  private call(req: Request, transfer: Transferable[] = []): Promise<Reply> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.replies.set(id, resolve);
      this.worker.postMessage({ id, ...req }, transfer);
    });
  }

  private ctx(): CanvasRenderingContext2D {
    return this.padCanvas().nativeElement.getContext('2d', { willReadFrequently: true })!;
  }

  private stopped(message: string): void {
    this.busy.set(null);
    this.problem.set(message);
  }

  protected async solve(): Promise<void> {
    const n = this.grid();
    this.problem.set('');
    this.busy.set(`Solving the transport on a ${n} by ${n} grid. This is the slow part.`);
    const rgba = new Uint8Array(this.ctx().getImageData(0, 0, PAD, PAD).data.buffer);
    const reply = await this.call(
      { kind: 'solve', rgba, side: PAD, grid: n, throwMm: this.throwMm() },
      [rgba.buffer],
    );
    this.solveMs.set(reply.ms);
    this.accept(reply);
  }

  protected async setThrow(mm: number): Promise<void> {
    this.throwMm.set(mm);
    if (!this.design()) return;
    this.busy.set('Rebuilding the surface for the new wall');
    this.accept(await this.call({ kind: 'redesign', throwMm: mm }));
  }

  private accept(reply: Reply): void {
    if (reply.kind === 'error') {
      this.stopped(`The solver stopped: ${reply.message}`);
      return;
    }
    if (reply.kind !== 'designed') return;
    this.busy.set(null);
    this.surface++;
    this.screens.clear();
    this.screen.set(null);
    this.screenShare.set(1);
    this.design.set(reply);
    this.refreshScreen();
  }

  /** Traces the wall the controls ask for, unless it is traced already or a trace is running. */
  private async refreshScreen(): Promise<void> {
    const d = this.design();
    if (!d || this.tracing) return;
    const sun = this.sun();
    const screenMm = this.throwMm() * this.screenShare();
    const key = `${screenMm}|${sun}`;
    const known = this.screens.get(key);
    if (known) {
      this.screen.set(known);
      return;
    }
    const rays = d.target.length * (sun ? 18 * 18 : 6 * 6);
    this.tracing = true;
    this.busy.set(
      `Tracing ${(rays / 1e6).toFixed(1)} million rays from ${sun ? 'the Sun' : 'a point'}`,
    );
    const surface = this.surface;
    const reply = await this.call({ kind: 'trace', screenMm, sun });
    this.tracing = false;
    if (reply.kind === 'error') {
      this.stopped(`The tracer stopped: ${reply.message}`);
      return;
    }
    this.busy.set(null);
    if (reply.kind === 'screen' && surface === this.surface) {
      this.screens.set(key, reply);
      this.screen.set(reply);
    }
    this.refreshScreen();
  }

  protected async downloadStl(): Promise<void> {
    const reply = await this.call({ kind: 'stl' });
    if (reply.kind === 'error') this.problem.set(`The STL writer stopped: ${reply.message}`);
    if (reply.kind !== 'stl') return;
    const blob = new Blob([reply.bytes as Uint8Array<ArrayBuffer>], { type: 'model/stl' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `caustic-slab-${this.throwMm() / 10}cm.stl`;
    a.click();
    // Safari can drop a download whose URL is revoked in the same task as the click.
    setTimeout(() => URL.revokeObjectURL(url));
  }

  protected clear(): void {
    const c = this.ctx();
    c.fillStyle = '#000';
    c.fillRect(0, 0, PAD, PAD);
  }

  /** Draws `image` on the pad, cropped to its central square as the command crops a PNG. */
  private cover(image: ImageBitmap): void {
    const side = Math.min(image.width, image.height);
    this.clear();
    const [x, y] = [(image.width - side) / 2, (image.height - side) / 2];
    this.ctx().drawImage(image, x, y, side, side, 0, 0, PAD, PAD);
  }

  /** Puts a picture from public/caustics/ on the pad; false, with the reason shown, if it failed. */
  protected async preset(file: string): Promise<boolean> {
    try {
      const response = await fetch(assetUrl(`caustics/${file}`));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // No colour management, so the pad holds the PNG's own grey values, as read_png sees them.
      const image = await createImageBitmap(await response.blob(), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
      });
      this.cover(image);
      return true;
    } catch (e) {
      this.stopped(`Could not load ${file}: ${e instanceof Error ? e.message : e}`);
      return false;
    }
  }

  protected async upload(event: Event): Promise<void> {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      this.cover(await createImageBitmap(file));
    } catch {
      this.problem.set(`This browser cannot open ${file.name}.`);
    }
  }

  protected write(word: string): void {
    const text = word.trim();
    if (!text) return;
    const c = this.ctx();
    this.clear();
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'bold 100px system-ui, sans-serif';
    const size = Math.min(120, (100 * (PAD - 32)) / c.measureText(text).width);
    c.font = `bold ${size}px system-ui, sans-serif`;
    c.fillText(text, PAD / 2, PAD / 2);
  }

  private padPoint(e: PointerEvent): { x: number; y: number } {
    const box = this.padCanvas().nativeElement.getBoundingClientRect();
    return {
      x: ((e.clientX - box.left) / box.width) * PAD,
      y: ((e.clientY - box.top) / box.height) * PAD,
    };
  }

  protected penDown(e: PointerEvent): void {
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    this.pen = this.padPoint(e);
    const c = this.ctx();
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(this.pen.x, this.pen.y, BRUSH / 2, 0, 2 * Math.PI);
    c.fill();
  }

  protected penMove(e: PointerEvent): void {
    if (!this.pen) return;
    const to = this.padPoint(e);
    const c = this.ctx();
    c.strokeStyle = '#fff';
    c.lineWidth = BRUSH;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(this.pen.x, this.pen.y);
    c.lineTo(to.x, to.y);
    c.stroke();
    this.pen = to;
  }
}
