/**
 * A 1-bit bitmap, one byte per cell (0 or 1), row-major. Cells are "art pixels":
 * the renderer decides how many CSS pixels a cell covers (the brand uses 2).
 */
export interface Bitmap {
  readonly w: number;
  readonly h: number;
  readonly bits: Uint8Array;
}

export function bitmap(w: number, h: number, bits?: Uint8Array): Bitmap {
  return { w, h, bits: bits ?? new Uint8Array(w * h) };
}

export function at(b: Bitmap, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= b.w || y >= b.h) return 0;
  return b.bits[y * b.w + x] ?? 0;
}

/**
 * Turns a bitmap into ONE SVG path made of horizontal runs, one subpath per run.
 * Coordinates are integers times `scale`, so every edge lands on a whole unit.
 * Vertically repeated runs are merged into taller rectangles to keep the string short.
 */
export function bitmapPath(b: Bitmap, scale = 1, ox = 0, oy = 0): string {
  // Collect runs per row: key "x0,x1" -> open rectangle.
  type Rect = { x0: number; x1: number; y0: number; y1: number };
  const done: Rect[] = [];
  let open = new Map<string, Rect>();
  for (let y = 0; y < b.h; y++) {
    const next = new Map<string, Rect>();
    let x = 0;
    while (x < b.w) {
      if (!b.bits[y * b.w + x]) {
        x++;
        continue;
      }
      const x0 = x;
      while (x < b.w && b.bits[y * b.w + x]) x++;
      const key = `${x0},${x}`;
      const prev = open.get(key);
      if (prev) {
        prev.y1 = y + 1;
        next.set(key, prev);
        open.delete(key);
      } else {
        next.set(key, { x0, x1: x, y0: y, y1: y + 1 });
      }
    }
    for (const r of open.values()) done.push(r);
    open = next;
  }
  for (const r of open.values()) done.push(r);
  let d = "";
  for (const r of done) {
    const w = (r.x1 - r.x0) * scale;
    const h = (r.y1 - r.y0) * scale;
    d += `M${r.x0 * scale + ox} ${r.y0 * scale + oy}h${w}v${h}h-${w}z`;
  }
  return d;
}

/** Minimal escaping for an SVG inside a CSS url("data:...") or an img src. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml,${svg
    .replace(/"/g, "'")
    .replace(/%/g, "%25")
    .replace(/#/g, "%23")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")}`;
}

/**
 * A standalone SVG for a bitmap. Width and height are in CSS pixels at `scale`.
 * `shape-rendering="crispEdges"` turns off anti-aliasing so a non-integer device
 * scale still produces exactly two colours (uneven widths, but no grey).
 */
export function bitmapSvg(b: Bitmap, scale: number, fill = "#000"): string {
  const W = b.w * scale;
  const H = b.h * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges"><path fill="${fill}" d="${bitmapPath(b, scale)}"/></svg>`;
}
