// caustics in wasm against `caustics design`: the numbers it prints, except the timings and the
// error percentages, which the wrapper does not return.
import { inflateSync } from 'node:zlib';
import { crate, flag, read, same, transcripts } from './lib.mjs';

const { Slab } = crate('caustics');

/** Pixels of an 8-bit grey, non-interlaced PNG, which is what the Saturn example writes. */
function greyPng(png) {
  let width = 0;
  let height = 0;
  const idat = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
      if (body[8] !== 8 || body[9] !== 0 || body[12] !== 0) throw new Error('not an 8-bit grey PNG');
    } else if (type === 'IDAT') {
      idat.push(body);
    }
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (width + 1)];
    for (let x = 0; x < width; x++) {
      const a = x ? px[y * width + x - 1] : 0;
      const b = y ? px[(y - 1) * width + x] : 0;
      const c = x && y ? px[(y - 1) * width + x - 1] : 0;
      const p = a + b - c;
      const paeth =
        Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predict = [0, a, b, (a + b) >> 1, paeth][filter];
      px[y * width + x] = (raw[y * (width + 1) + 1 + x] + predict) & 255;
    }
  }
  return { width, height, px };
}

for (const t of transcripts('caustics/saturn.txt')) {
  const picture = greyPng(read(`web/public/caustics/${t.args[2]}`));
  // As the page's drawing pad holds it: grey in every channel, opaque.
  const rgba = new Uint8Array(4 * picture.px.length);
  picture.px.forEach((v, i) => rgba.set([v, v, v, 255], 4 * i));
  const throwMm = Number(flag(t.args, 'throw') ?? 1000);
  const slab = Slab.solve(rgba, picture.width, Number(flag(t.args, 'grid')), throwMm);
  const parallel = slab.trace(throwMm, false, 6, 1n);
  const sun = slab.trace(throwMm, true, 18, 1n);
  const heights = slab.heights_mm;
  const printed = (pattern) => {
    const m = t.text.match(pattern);
    if (!m) throw new Error(`${pattern} is not in the fixture`);
    return m[1];
  };

  same('thickness, mm', `${Math.min(...heights).toFixed(2)} to ${Math.max(...heights).toFixed(2)}`, printed(/mm, (\S+ to \S+) mm thick/));
  same('steepest tilt, degrees', slab.steepest_deg.toFixed(1), printed(/steepest +(\S+) degrees/));
  same('transport steps', String(slab.steps), printed(/transport +(\d+) steps/));
  same('light misplaced, %', (100 * slab.misplaced).toFixed(2), printed(/steps, (\S+)% of the light misplaced/));
  same('not a gradient, %', (100 * slab.curl).toFixed(3), printed(/not a gradient +(\S+)%/));
  same('point of light, SSIM', parallel.ssim.toFixed(3), printed(/parallel .*SSIM (\S+)/));
  same('point of light, % landed', (100 * parallel.landed).toFixed(1), printed(/parallel .*, (\S+)% of the light lands/));
  same('sunlight, SSIM', sun.ssim.toFixed(3), printed(/sunlight .*SSIM (\S+)/));
  same("design blurred by the Sun's disc, SSIM", slab.sun_limit_ssim().toFixed(3), printed(/pixel disc scores .*SSIM (\S+)/));
}
