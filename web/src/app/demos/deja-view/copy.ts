/** An edited copy made by the browser's canvas, for the library to find again. */
export interface Edit {
  /** Share of the photo's area kept, 0 to 1. */
  area: number;
  /** Turn, counterclockwise on screen. */
  degrees: number;
  mirror: boolean;
  /** JPEG quality, 0 to 1. */
  quality: number;
}

/** The copy is shrunk so that its longer side is at most this, as a phone would share it. */
const COPY_SIDE = 640;

/**
 * Crops `photo` around a point a little up and right of the middle, turns the crop about its
 * centre (what the turn brings in from outside the crop is the rest of the photo, or grey past
 * its edge), mirrors it, shrinks it and saves it as a JPEG.
 */
export function makeCopy(photo: ImageBitmap, e: Edit): Promise<Blob> {
  const k = Math.sqrt(e.area);
  const cw = photo.width * k;
  const ch = photo.height * k;
  const cx = Math.min(Math.max(0.55 * photo.width, cw / 2), photo.width - cw / 2);
  const cy = Math.min(Math.max(0.45 * photo.height, ch / 2), photo.height - ch / 2);
  const s = Math.min(1, COPY_SIDE / Math.max(cw, ch));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cw * s));
  canvas.height = Math.max(1, Math.round(ch * s));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  if (e.mirror) ctx.scale(-1, 1);
  ctx.rotate((-e.degrees * Math.PI) / 180);
  ctx.scale(s, s);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, -cx, -cy);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('the browser could not save the copy'))),
      'image/jpeg',
      e.quality,
    ),
  );
}
