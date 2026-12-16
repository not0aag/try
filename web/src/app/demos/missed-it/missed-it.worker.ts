/// <reference lib="webworker" />
import init, { Network } from '../../../wasm/missed-it/missed-it';
import { assetUrl } from '../../wasm';
import type { FromWorker, ToWorker } from './trip';

let network: Network | undefined;

async function unzip(buf: ArrayBuffer): Promise<Uint8Array> {
  const bytes = new Uint8Array(buf);
  // A server may already have undone the gzip with Content-Encoding.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function load(): Promise<void> {
  const [, file] = await Promise.all([
    init({ module_or_path: assetUrl('wasm/missed-it/missed-it_bg.wasm') }),
    fetch(assetUrl('missed-it/carta.bin.gz')).then((r) => {
      if (!r.ok) throw new Error(`carta.bin.gz: ${r.status}`);
      return r.arrayBuffer();
    }),
  ]);
  const bytes = await unzip(file);
  const feedLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
  network = new Network(bytes.subarray(4, 4 + feedLength));
  const shapes = bytes.slice(4 + feedLength).buffer;
  post({ kind: 'ready', feed: JSON.parse(network.stops()), shapes }, [shapes]);
}

function post(m: FromWorker, transfer: Transferable[] = []): void {
  postMessage(m, transfer);
}

const loaded = load().catch((e) => post({ kind: 'error', message: String(e) }));

function isRequest(m: unknown): m is ToWorker {
  const r = m as ToWorker;
  return (
    typeof r === 'object' &&
    r !== null &&
    Number.isInteger(r.id) &&
    typeof r.date === 'string' &&
    [r.from, r.to, r.at, r.samples].every((n) => Number.isInteger(n) && n >= 0) &&
    Number.isFinite(r.scale)
  );
}

addEventListener('message', async ({ data }: MessageEvent<unknown>) => {
  if (!isRequest(data)) {
    post({ kind: 'error', message: 'The router got a message it does not understand.' });
    return;
  }
  await loaded;
  if (!network) return;
  try {
    const plan = JSON.parse(
      network.plan(data.date, data.from, data.to, data.at, data.samples, data.scale),
    );
    post({ kind: 'plan', id: data.id, plan });
    post({ kind: 'hindsight', id: data.id, hindsight: JSON.parse(network.hindsight()) });
  } catch (e) {
    post({ kind: 'error', id: data.id, message: e instanceof Error ? e.message : String(e) });
  }
});
