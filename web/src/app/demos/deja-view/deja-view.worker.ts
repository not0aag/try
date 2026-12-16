/// <reference lib="webworker" />
import init, { Analysed, analyseFile, analyseRgba, compare } from '../../../wasm/deja-view/deja-view';
import { assetUrl } from '../../wasm';
import type { CompareRequest, PhotoFacts, PhotoIn, WorkerReply } from './protocol';

/** Longest side handed to the library when the browser has to decode the file itself. */
const LARGEST_SIDE = 2400;
const KEEP = 6;

const ready = init({ module_or_path: assetUrl('wasm/deja-view/deja-view_bg.wasm') });
const kept = new Map<string, Analysed>();

function post(reply: WorkerReply): void {
  postMessage(reply);
}

/**
 * The library reads JPEG and PNG. Anything else the browser can show (HEIC on Safari, WebP,
 * AVIF) is decoded here and handed over as pixels.
 */
async function decodeAndAnalyse(bytes: ArrayBuffer): Promise<Analysed> {
  try {
    return analyseFile(new Uint8Array(bytes));
  } catch (libraryError) {
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([bytes]));
    } catch {
      throw libraryError;
    }
    const s = Math.min(1, LARGEST_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * s));
    const h = Math.max(1, Math.round(bitmap.height * s));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    return analyseRgba(new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer), w, h);
  }
}

async function analysed(id: number, p: PhotoIn): Promise<[Analysed, number]> {
  const old = kept.get(p.key);
  if (old) {
    kept.delete(p.key);
    kept.set(p.key, old);
    return [old, 0];
  }
  post({ id, stage: `Finding corners in ${p.name}` });
  const t0 = performance.now();
  const a = await decodeAndAnalyse(p.bytes);
  const ms = performance.now() - t0;
  kept.set(p.key, a);
  for (const [key, photo] of kept) {
    if (kept.size <= KEEP) break;
    kept.delete(key);
    photo.free();
  }
  return [a, ms];
}

function facts(a: Analysed, ms: number): PhotoFacts {
  return {
    width: a.width,
    height: a.height,
    originalWidth: a.originalWidth,
    originalHeight: a.originalHeight,
    corners: a.corners,
    ms,
  };
}

function isRequest(m: unknown): m is CompareRequest {
  const r = m as CompareRequest;
  return (
    typeof r === 'object' &&
    r !== null &&
    Number.isInteger(r.id) &&
    Array.isArray(r.photos) &&
    r.photos.length === 2 &&
    r.photos.every((p) => typeof p?.key === 'string' && typeof p.name === 'string' && p.bytes instanceof ArrayBuffer)
  );
}

addEventListener('message', async ({ data }: MessageEvent<unknown>) => {
  if (!isRequest(data)) {
    post({ id: -1, error: 'the worker got a message it does not understand' });
    return;
  }
  const { id, photos } = data;
  try {
    await ready;
    const [a, msA] = await analysed(id, photos[0]);
    const [b, msB] = await analysed(id, photos[1]);
    post({ id, stage: 'Matching corners' });
    const t0 = performance.now();
    const comparison = JSON.parse(compare(a, b, photos[0].name, photos[1].name));
    post({
      id,
      comparison,
      facts: [facts(a, msA), facts(b, msB)],
      compareMs: performance.now() - t0,
    });
  } catch (e) {
    post({ id, error: e instanceof Error ? e.message : String(e) });
  }
});
