// missed-it in wasm, on the packed feed the page loads, against `missed-it plan` on the
// unzipped CARTA feed it was packed from.
import { gunzipSync } from 'node:zlib';
import { crate, flag, read, same, transcripts } from './lib.mjs';

const { Network } = crate('missed-it');
// Same layout missed-it.worker.ts reads: a u32 length, the packed feed, then route shapes.
const file = gunzipSync(read('web/public/missed-it/carta.bin.gz'));
const net = new Network(file.subarray(4, 4 + file.readUInt32LE(0)));
const stops = JSON.parse(net.stops()).stops;

function stop(id) {
  const i = stops.findIndex((s) => s[0] === id);
  if (i < 0) throw new Error(`no stop ${id} in the packed feed`);
  return i;
}

for (const t of transcripts('missed-it/plan.txt')) {
  const [h, m] = flag(t.args, 'at').split(':').map(Number);
  const plan = JSON.parse(
    net.plan(
      flag(t.args, 'date'),
      stop(flag(t.args, 'from')),
      stop(flag(t.args, 'to')),
      h * 3600 + m * 60,
      Number(flag(t.args, 'samples') ?? 2000),
      1,
    ),
  );
  // report::plan ends its last line with a newline; the fixture drops trailing blank lines.
  same(t.command, `${plan.header}\n\n${JSON.parse(net.hindsight()).text}`.trimEnd(), t.text);
}
