/**
 * Resolves a file under public/ or src/wasm/ against the page's base href, so the same
 * code works at /try/ on GitHub Pages and at / under `ng serve`. Works in workers too,
 * where there is no document: Angular emits worker chunks at the site root.
 */
export function assetUrl(path: string): URL {
  const base = typeof document !== 'undefined' ? document.baseURI : self.location.href;
  return new URL(path, base);
}
