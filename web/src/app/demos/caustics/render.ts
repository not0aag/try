/** Turns the library's grids into pixels. Pure functions, so node can check them. */

/** Linear light to an sRGB byte, as caustics::image::write_png encodes it. */
function srgbByte(linear: number): number {
  const v = Math.min(1, Math.max(0, linear));
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.round(255 * c);
}

/**
 * Light on the floor (or the target density) as RGBA, `white` mapping to full brightness. The
 * command writes its PNGs with white at the target's largest value; doing the same here keeps
 * the target and the traces comparable. Tinted the colour of late sunlight.
 */
export function lightPixels(
  light: ArrayLike<number>,
  white: number,
): Uint8ClampedArray<ArrayBuffer> {
  const px = new Uint8ClampedArray(light.length * 4);
  for (let k = 0; k < light.length; k++) {
    const b = srgbByte(light[k] / white);
    px[4 * k] = b;
    px[4 * k + 1] = Math.round(b * 0.95);
    px[4 * k + 2] = Math.round(b * 0.86);
    px[4 * k + 3] = 255;
  }
  return px;
}

/** Colour ramp for curvature, from the site palette: ink, plum, coral, sun, pale gold. */
const RAMP = [
  [30, 14, 13],
  [110, 53, 84],
  [240, 138, 93],
  [255, 171, 63],
  [255, 211, 107],
];

function ramp(t: number): number[] {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(Math.floor(x), RAMP.length - 2);
  const f = x - i;
  return RAMP[i].map((a, c) => a + f * (RAMP[i + 1][c] - a));
}

/**
 * The slab's top surface (heights in millimetres on an `n` by `n` grid over `sizeMm`), lit from
 * the top left with slopes exaggerated `exaggerate` times, and coloured by how sharply it
 * curves inward, as in the README's curvature picture. The heights alone are mostly one broad
 * mound; the curvature is where the picture shows, since curving inward gathers light.
 */
export function reliefPixels(
  heights: ArrayLike<number>,
  n: number,
  sizeMm: number,
  exaggerate: number,
): Uint8ClampedArray<ArrayBuffer> {
  const cell = sizeMm / n;
  const at = (i: number, j: number) =>
    heights[Math.min(n - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
  const inward = new Float64Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      inward[j * n + i] = 4 * at(i, j) - at(i + 1, j) - at(i - 1, j) - at(i, j + 1) - at(i, j - 1);
    }
  }
  // Stretch the colours between the 1st and 99th percentiles, so a few sharp cells at the edge
  // do not wash out the rest.
  const sorted = Float64Array.from(inward).sort();
  const lo = sorted[Math.floor(0.01 * sorted.length)];
  const hi = sorted[Math.floor(0.99 * sorted.length)];
  const span = hi > lo ? hi - lo : 1;
  const sun = [-0.5, -0.6, 0.62].map((v, _, a) => v / Math.hypot(...a));
  const px = new Uint8ClampedArray(n * n * 4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const gx = (exaggerate * (at(i + 1, j) - at(i - 1, j))) / (2 * cell);
      const gy = (exaggerate * (at(i, j + 1) - at(i, j - 1))) / (2 * cell);
      const lit = Math.max(0, (-gx * sun[0] - gy * sun[1] + sun[2]) / Math.hypot(gx, gy, 1));
      const shade = 0.5 + 0.5 * lit;
      const colour = ramp((inward[j * n + i] - lo) / span);
      const k = 4 * (j * n + i);
      for (let c = 0; c < 3; c++) px[k + c] = shade * colour[c];
      px[k + 3] = 255;
    }
  }
  return px;
}

/** Puts RGBA pixels of an `n` by `n` grid on a canvas of that size. */
export function paint(
  canvas: HTMLCanvasElement,
  px: Uint8ClampedArray<ArrayBuffer>,
  n: number,
): void {
  canvas.width = n;
  canvas.height = n;
  canvas.getContext('2d')!.putImageData(new ImageData(px, n, n), 0, 0);
}
