// How large the page is drawn. The Mac app draws all of it larger for a person who needs larger text,
// by the web view's page zoom.

let zoom = 1;
const told = new Set<() => void>();

/** How many points of the screen one of the page's pixels is. */
export const pageZoom = (): number => zoom;

export function setPageZoom(to: number): void {
  if (to === zoom) return;
  zoom = to;
  for (const tell of [...told]) tell();
}

/**
 * Tells of another zoom; returns what ends it. The page's own size need not change with it: a window
 * that grows with its text is as many of the page's pixels as before.
 */
export function onPageZoom(tell: () => void): () => void {
  told.add(tell);
  return () => told.delete(tell);
}

/**
 * How many of the screen's pixels one of the page's is: what a canvas is drawn at to be sharp. WebKit
 * counts the page zoom in `devicePixelRatio` since Safari 26.4, and left it out before. A Mac's screen has
 * one pixel to a point or two, which no text size makes of the other: any other ratio has it in.
 */
export function screenPixels(): number {
  const ratio = globalThis.devicePixelRatio || 1;
  return ratio === 1 || ratio === 2 ? ratio * zoom : ratio;
}

/** How many of the screen's pixels a point of it is, whatever the page zoom. */
export const pointPixels = (): number => screenPixels() / zoom;
