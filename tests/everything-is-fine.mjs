// The fine simulator in wasm against `fine shrink` and `fine explore`. The wrapper returns JSON,
// so the text the command prints is put back together here from the same fields.
import { crate, flag, read, same, transcripts } from './lib.mjs';

const { Cluster } = crate('everything-is-fine');

function cluster(args) {
  const bugs = args.flatMap((a, i) => (a === '--bug' ? [args[i + 1]] : []));
  return new Cluster(
    Number(flag(args, 'nodes') ?? 5),
    flag(args, 'chaos') ?? 'medium',
    bugs.join(','),
    !args.includes('--no-noop'),
  );
}

/** `fmt_t` in sim.rs. */
const fmtT = (us) => `${Math.floor(us / 1e6)}.${String(Math.floor((us % 1e6) / 1000)).padStart(3, '0')}s`;

for (const t of transcripts('everything-is-fine/shrink-54159.txt')) {
  const seed = flag(t.args, 'seed');
  const s = JSON.parse(cluster(t.args).shrink(BigInt(seed)));
  const run = s.replay;
  const st = run.stats;
  const lines = [
    `seed ${seed}: ${s.before} faults cut to ${run.plan.length} in ${s.runs} runs`,
    '',
    ...run.plan.map((p, i) => `${String(i + 1).padStart(4)}  ${fmtT(p.at).padStart(8)}  ${p.story}`),
    '',
    `${st.committed} entries committed, ${st.completed} of ${st.completed + st.pending} client operations answered, ${st.elections} elections, ${st.dropped} of ${st.messages} messages lost.`,
    `Everything is not fine: ${run.violation.text}.`,
  ];
  same(t.command, lines.join('\n'), t.text);
  same(`${t.command} (the picture)`, s.svg, read(`tests/fixtures/everything-is-fine/${flag(t.args, 'svg')}`).toString());
}

for (const t of transcripts('everything-is-fine/explore.txt')) {
  const c = cluster(t.args);
  const seeds = Number(flag(t.args, 'seeds'));
  const failed = [];
  let undecided = 0;
  for (let seed = 0; seed < seeds; seed++) {
    const [code, why] = JSON.parse(c.check(BigInt(seed)));
    if (why !== null) failed.push(`  seed ${seed}: ${why}`);
    else if (code === 4) undecided++;
  }
  const lines = [`${failed.length} of ${seeds} seeds failed.`, ...failed.slice(0, 10)];
  if (failed.length > 10) lines.push(`  ... and ${failed.length - 10} more`);
  if (undecided) lines.push(`${undecided} passing seeds had a key the checker gave up on.`);
  // The command also prints how long it took and on how many threads.
  same(t.command, lines.join('\n'), t.text.replace(/ \([^)]* threads\)\./, '.'));
  c.free();
}
