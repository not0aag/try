/// <reference lib="webworker" />
import init, { Cluster } from '../../../wasm/everything-is-fine/everything-is-fine';
import { assetUrl } from '../../wasm';
import type { FromWorker, Options, Run, Shrunk, ToWorker } from './replay';

const ready = init({ module_or_path: assetUrl('wasm/everything-is-fine/everything-is-fine_bg.wasm') });

/** Seeds between progress messages in a sweep. */
const BATCH = 25;
const U64_LIMIT = 2n ** 64n;

function post(msg: FromWorker): void {
  postMessage(msg);
}

function cluster(o: Options): Cluster {
  return new Cluster(o.nodes, o.chaos, o.bug, !o.noNoop);
}

function isRequest(m: unknown): m is ToWorker {
  const r = m as ToWorker;
  if (typeof r !== 'object' || r === null || typeof r.options !== 'object' || r.options === null) return false;
  const o = r.options;
  if (!Number.isInteger(o.nodes) || typeof o.chaos !== 'string' || typeof o.bug !== 'string') return false;
  if (r.kind === 'run') return Number.isInteger(r.id) && /^\d{1,20}$/.test(r.seed) && BigInt(r.seed) < U64_LIMIT;
  return r.kind === 'sweep' && Number.isInteger(r.from) && r.from >= 0 && Number.isInteger(r.count) && r.count >= 0;
}

addEventListener('message', async ({ data }: MessageEvent<unknown>) => {
  if (!isRequest(data)) {
    post({ kind: 'error', message: 'The simulator got a message it does not understand.' });
    return;
  }
  let c: Cluster | undefined;
  try {
    await ready;
    c = cluster(data.options);
    if (data.kind === 'run') {
      const seed = BigInt(data.seed);
      const run: Run = JSON.parse(c.run(seed));
      post({ kind: 'run', id: data.id, run });
      if (run.violation) {
        const shrunk: Shrunk = JSON.parse(c.shrink(seed));
        post({ kind: 'shrunk', id: data.id, shrunk });
      }
      return;
    }
    for (let done = 0; done < data.count; ) {
      const size = Math.min(BATCH, data.count - done);
      const codes = new Uint8Array(size);
      const failed: [number, string][] = [];
      for (let k = 0; k < size; k++) {
        const seed = data.from + done + k;
        const [code, why]: [number, string | null] = JSON.parse(c.check(BigInt(seed)));
        codes[k] = code;
        if (why !== null) failed.push([seed, why]);
      }
      done += size;
      post({ kind: 'sweep', done, codes, failed });
    }
  } catch (e) {
    const id = data.kind === 'run' ? data.id : undefined;
    post({ kind: 'error', id, message: e instanceof Error ? e.message : String(e) });
  } finally {
    c?.free();
  }
});
