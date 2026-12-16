/// <reference lib="webworker" />
import init, { Slab } from '../../../wasm/caustics/caustics';
import { assetUrl } from '../../wasm';
import type { Reply, Request } from './protocol';

const ready = init({ module_or_path: assetUrl('wasm/caustics/caustics_bg.wasm') });
let slab: Slab | undefined;

function designed(ms: number): Reply {
  const s = slab!;
  return {
    kind: 'designed',
    ms,
    target: s.target,
    heights: s.heights_mm,
    steps: s.steps,
    misplaced: s.misplaced,
    curl: s.curl,
    steepest: s.steepest_deg,
    sunLimit: s.sun_limit_ssim(),
  };
}

function handle(req: Request): Reply {
  const t0 = performance.now();
  switch (req.kind) {
    case 'solve':
      slab?.free();
      slab = Slab.solve(req.rgba, req.side, req.grid, req.throwMm);
      return designed(performance.now() - t0);
    case 'redesign':
      slab!.redesign(req.throwMm);
      return designed(performance.now() - t0);
    case 'trace': {
      // The command's ray counts: 6 by 6 per cell from a point, three times that along each
      // axis from the Sun, seed 1.
      const screen = slab!.trace(req.screenMm, req.sun, req.sun ? 18 : 6, 1n);
      const reply: Reply = {
        kind: 'screen',
        ms: performance.now() - t0,
        image: screen.image,
        ssim: screen.ssim,
        landed: screen.landed,
      };
      screen.free();
      return reply;
    }
    case 'stl':
      return { kind: 'stl', ms: performance.now() - t0, bytes: slab!.stl() };
  }
}

function isRequest(m: unknown): m is Request & { id: number } {
  const r = m as Request & { id: number };
  if (typeof r !== 'object' || r === null || !Number.isInteger(r.id)) return false;
  switch (r.kind) {
    case 'solve':
      return (
        r.rgba instanceof Uint8Array &&
        Number.isInteger(r.side) &&
        Number.isInteger(r.grid) &&
        r.grid >= 16 &&
        r.grid <= 512 &&
        r.throwMm > 0
      );
    case 'redesign':
      return r.throwMm > 0;
    case 'trace':
      return r.screenMm > 0 && typeof r.sun === 'boolean';
    case 'stl':
      return true;
    default:
      return false;
  }
}

addEventListener('message', async ({ data }: MessageEvent<unknown>) => {
  const id = (data as { id?: unknown } | null)?.id;
  try {
    if (!isRequest(data)) throw new Error('the worker got a message it does not understand');
    await ready;
    postMessage({ id, ...handle(data) });
  } catch (e) {
    postMessage({ id, kind: 'error', ms: 0, message: e instanceof Error ? e.message : String(e) });
  }
});
