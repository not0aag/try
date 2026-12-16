/** Messages between the page and deja-view.worker.ts. */

export interface PhotoIn {
  /** Same key, same photo: the worker keeps the last few analyses. */
  key: string;
  name: string;
  bytes: ArrayBuffer;
}

export interface CompareRequest {
  id: number;
  photos: [PhotoIn, PhotoIn];
}

export interface PhotoFacts {
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  corners: number;
  /** Milliseconds spent decoding and analysing; 0 when the analysis was kept from before. */
  ms: number;
}

/** `[x1, y1, x2, y2]`: a pixel centre in the first photo and its twin in the second. */
export type Line = [number, number, number, number];
export type Pt = [number, number];

/** The JSON from `compare` in wasm/deja-view/src/lib.rs. */
export interface Comparison {
  found: boolean;
  sentence: string;
  kind: 'Same' | 'Inside' | 'Overlap' | null;
  byCorners: boolean;
  mirrored: boolean;
  agreement: number | null;
  cornerShare: number | null;
  rejected: boolean;
  candidates: Line[];
  inliers: Line[];
  region: [Pt[], Pt[]];
  differs: [Pt[][], Pt[][]];
  hashes: { phash: number; phashMirrored: number; dhash: number; radius: number };
  minAgreement: number;
  strongAgreement: number;
  minCornerShare: number;
  minInliers: number;
}

export type WorkerReply =
  | { id: number; stage: string }
  | { id: number; comparison: Comparison; facts: [PhotoFacts, PhotoFacts]; compareMs: number }
  | { id: number; error: string };
