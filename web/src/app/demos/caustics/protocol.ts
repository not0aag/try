/** Messages between the page and caustics.worker.ts. Lengths in millimetres. */
export type Request =
  | { kind: 'solve'; rgba: Uint8Array; side: number; grid: number; throwMm: number }
  | { kind: 'redesign'; throwMm: number }
  | { kind: 'trace'; screenMm: number; sun: boolean }
  | { kind: 'stl' };

export interface Designed {
  kind: 'designed';
  ms: number;
  /** The density the surface was designed for, mean 1. */
  target: Float64Array;
  heights: Float64Array;
  steps: number;
  misplaced: number;
  curl: number;
  steepest: number;
  /** SSIM of the target blurred by the Sun's disc at the design distance. */
  sunLimit: number;
}

export interface Screen {
  kind: 'screen';
  ms: number;
  image: Float64Array;
  ssim: number;
  landed: number;
}

export type Reply =
  | Designed
  | Screen
  | { kind: 'stl'; ms: number; bytes: Uint8Array }
  | { kind: 'error'; ms: number; message: string };
