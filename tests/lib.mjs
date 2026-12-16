// Shared by the tests: loads a crate that scripts/test-wasm.sh built for Node, reads fixtures,
// and compares.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** The `wasm-bindgen --target nodejs` build of wasm/<name>, from the directory in $WASM_NODE. */
export function crate(name) {
  const dir = process.env.WASM_NODE;
  if (!dir) throw new Error('WASM_NODE is not set; run scripts/test-wasm.sh');
  return require(join(dir, name, `${name}.js`));
}

/** A file of this repository, path from its root. */
export function read(path) {
  return readFileSync(join(root, path));
}

/**
 * The commands in a fixture: each "$ " line, its words, and what the native binary printed
 * after it, trailing blank lines dropped. Lines before the first command are provenance.
 */
export function transcripts(name) {
  const found = [];
  for (const line of read(`tests/fixtures/${name}`).toString('utf8').split('\n')) {
    if (line.startsWith('$ ')) found.push({ command: line.slice(2), lines: [] });
    else found.at(-1)?.lines.push(line);
  }
  return found.map(({ command, lines }) => ({
    command,
    args: command.split(' '),
    text: lines.join('\n').trimEnd(),
  }));
}

/** The word after `--name` in a command, or undefined. */
export function flag(args, name) {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
}

let failed = 0;

/** Prints ok or FAIL with the first line that differs; the exit code is set at the end. */
export function same(what, wasm, native) {
  if (wasm === native) {
    console.log(`ok    ${what}`);
    return;
  }
  failed++;
  const [w, n] = [wasm.split('\n'), native.split('\n')];
  let k = 0;
  while (w[k] === n[k]) k++;
  console.log(`FAIL  ${what}\n  line ${k + 1}\n  native: ${n[k]}\n  wasm:   ${w[k]}`);
}

process.on('exit', (code) => {
  if (code === 0 && failed) process.exitCode = 1;
});
