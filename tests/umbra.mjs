// umbra's wasm wrapper against `umbra list` and `umbra where` on the same trimmed ephemeris.
import { crate, flag, read, same, transcripts } from './lib.mjs';

const { Sky } = crate('umbra');
const sky = new Sky(read('web/public/umbra/de421-2017-2030.bsp'));

for (const t of transcripts('umbra/list.txt')) {
  const rows = JSON.parse(sky.list(flag(t.args, 'from'), flag(t.args, 'to')));
  same(t.command, rows.map((r) => r.line).join('\n'), t.text);
}

for (const t of transcripts('umbra/where.txt')) {
  sky.pick(t.args[2]);
  const seen = JSON.parse(sky.where(Number(flag(t.args, 'lat')), Number(flag(t.args, 'lon'))));
  same(t.command, seen.text, t.text);
}
