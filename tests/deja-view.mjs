// deja-view in wasm against `dejaview compare` on the page's five sample pairs.
import { crate, read, same, transcripts } from './lib.mjs';

const { analyseFile, compare } = crate('deja-view');

for (const t of transcripts('deja-view/compare.txt')) {
  const names = t.args.slice(2, 4);
  const [a, b] = names.map((n) => analyseFile(read(`web/public/deja-view/${n}`)));
  const c = JSON.parse(compare(a, b, names[0], names[1]));
  const lines = [c.sentence];
  if (c.found) {
    const agree = c.agreement === null ? 'too little texture to tell how many' : `${(100 * c.agreement).toFixed(0)}%`;
    lines.push(`  ${c.inliers.length} matching corners; ${agree} of the textured tiles agree`);
  }
  same(t.command, lines.join('\n'), t.text);
  a.free();
  b.free();
}
