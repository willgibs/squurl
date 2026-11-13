import { type Bitmap, at, bitmap, bitmapPath } from "./bitmap.ts";

/** The 16 by 16 logo. `#` solid, `%` cap (lit where x + y is even), `.` empty. */
export const ACORN = [
  "........##......",
  ".......##.......",
  "....%%%%%%%%....",
  "..%%%%%%%%%%%%..",
  ".%%%%%%%%%%%%%%.",
  ".%%%%%%%%%%%%%%.",
  "..############..",
  "..##.#########..",
  "..##.#########..",
  "..##.#########..",
  "...##########...",
  "...##########...",
  "....########....",
  ".....######.....",
  "......####......",
  ".......##.......",
] as const;

/** Parses a `#`/`%`/`.` drawing; `%` becomes a checker on (x + y) even. */
export function parseDrawing(rows: readonly string[]): Bitmap {
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  const b = bitmap(w, h);
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      b.bits[y * w + x] = ch === "#" || (ch === "%" && (x + y) % 2 === 0) ? 1 : 0;
    }
  });
  return b;
}

export const acornBitmap = (): Bitmap => parseDrawing(ACORN);

/**
 * Bloom: the cells within one cell (8-neighbourhood) of a lit cell that are not
 * lit themselves. Returned on a canvas one cell larger on every side.
 */
export function bloomBitmap(b: Bitmap, radius = 1): Bitmap {
  const out = bitmap(b.w + 2 * radius, b.h + 2 * radius);
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const sx = x - radius;
      const sy = y - radius;
      if (at(b, sx, sy)) continue;
      let near = 0;
      for (let dy = -radius; dy <= radius && !near; dy++) {
        for (let dx = -radius; dx <= radius && !near; dx++) near = at(b, sx + dx, sy + dy);
      }
      out.bits[y * out.w + x] = near;
    }
  }
  return out;
}

export interface AcornOptions {
  /** CSS pixels per logo pixel. Integer. Default 2 (one art pixel). */
  scale?: number;
  fill?: string;
  /** Dark-theme bloom: a dim one-pixel halo around lit pixels. */
  bloom?: { fill?: string; opacity?: number } | false;
  title?: string;
  /**
   * Crispness guard: device pixels per CSS pixel. When given, a logo pixel is
   * rounded to whole device pixels (so it may be a fractional CSS size).
   */
  deviceScale?: number;
}

/** CSS size of one cell at an integer scale, optionally snapped to device pixels. */
export function cellSize(scale: number, deviceScale?: number): number {
  const s = Math.max(1, Math.round(scale));
  if (!deviceScale || Number.isInteger(deviceScale)) return s;
  return Math.max(1, Math.round(s * deviceScale)) / deviceScale;
}

/** The acorn as one SVG path at an integer scale (one path for lit, one for the halo). */
export function acornPath(scale = 1, offset = 0): string {
  return bitmapPath(acornBitmap(), scale, offset, offset);
}

export function acornSvg(o: AcornOptions = {}): string {
  const scale = cellSize(o.scale ?? 2, o.deviceScale);
  const fill = o.fill ?? "currentColor";
  const b = acornBitmap();
  const pad = o.bloom ? 1 : 0;
  const size = (b.w + 2 * pad) * scale;
  let body = "";
  if (o.bloom) {
    const halo = bloomBitmap(b);
    body += `<path fill="${o.bloom.fill ?? fill}" fill-opacity="${o.bloom.opacity ?? 0.28}" d="${bitmapPath(halo, scale)}"/>`;
  }
  body += `<path fill="${fill}" d="${bitmapPath(b, scale, pad * scale, pad * scale)}"/>`;
  const label = o.title ? `<title>${o.title}</title>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img">${label}${body}</svg>`;
}
