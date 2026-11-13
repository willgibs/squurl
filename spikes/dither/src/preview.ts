import { type BayerSize, bayer } from "./bayer.ts";
import { fromBase64, toBase64 } from "./base64.ts";
import { type Bitmap, bitmap, bitmapPath, svgDataUrl } from "./bitmap.ts";

export { fromBase64, toBase64 };

/**
 * The 1-bit preview payload the core stores per item.
 * JSON: {"v":1,"w":48,"h":36,"b":"<base64>"}  bits are row-major, MSB first,
 * 1 = ink (the dark parts of the image).
 */
export interface Preview {
  v: 1;
  w: number;
  h: number;
  b: string;
}

export interface EncodeOptions {
  /** Maximum width in cells. Default 48. */
  maxWidth?: number;
  /** Cell budget; 2200 cells = 275 bytes = 368 base64 chars, about 400 bytes as JSON. Default 2200. */
  maxCells?: number;
  /** Ordered-dither matrix. Default 4 (matches the reveal). */
  n?: BayerSize;
  /** Stretch contrast between these luminance percentiles before dithering. Default [0.02, 0.98]. */
  levels?: [number, number];
}

/** Picks preview dimensions: about 48 wide, never over the cell budget. */
export function previewSize(srcW: number, srcH: number, maxWidth = 48, maxCells = 2200): { w: number; h: number } {
  const aspect = srcW / srcH;
  let w = Math.min(maxWidth, Math.floor(Math.sqrt(maxCells * aspect)));
  w = Math.max(1, w);
  let h = Math.max(1, Math.round(w / aspect));
  while (w * h > maxCells) {
    if (h > 1) h--;
    else w--;
  }
  return { w, h };
}

/**
 * Encodes RGBA pixels (e.g. ImageData.data) into a 1-bit ordered-dither preview.
 * Pure function: no DOM, runs in a worker, Node or Swift-ported as-is.
 */
export function encodePreview(rgba: Uint8ClampedArray | Uint8Array, srcW: number, srcH: number, o: EncodeOptions = {}): Preview {
  const { w, h } = previewSize(srcW, srcH, o.maxWidth ?? 48, o.maxCells ?? 2200);
  const n = o.n ?? 4;
  // Area-average downsample to luminance (Rec. 709 weights on sRGB values;
  // linearising first made almost no visible difference at 1 bit).
  const lum = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor((y * srcH) / h);
    const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * srcH) / h));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor((x * srcW) / w);
      const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * srcW) / w));
      let sum = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = (sy * srcW + sx) * 4;
          const a = (rgba[i + 3] ?? 255) / 255;
          // Composite transparent pixels over white (paper).
          const r = (rgba[i] ?? 0) * a + 255 * (1 - a);
          const g = (rgba[i + 1] ?? 0) * a + 255 * (1 - a);
          const b = (rgba[i + 2] ?? 0) * a + 255 * (1 - a);
          sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          count++;
        }
      }
      lum[y * w + x] = sum / count / 255;
    }
  }
  // Contrast stretch between percentiles so low-contrast images still read.
  const [pLo, pHi] = o.levels ?? [0.02, 0.98];
  const sorted = Float32Array.from(lum).sort();
  const lo = sorted[Math.floor(pLo * (sorted.length - 1))] ?? 0;
  const hi = sorted[Math.floor(pHi * (sorted.length - 1))] ?? 1;
  const span = Math.max(1e-3, hi - lo);
  const m = bayer(n);
  const levels = n * n;
  const bytes = new Uint8Array(Math.ceil((w * h) / 8));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = Math.min(1, Math.max(0, ((lum[i] ?? 0) - lo) / span));
      const threshold = ((m[(y % n) * n + (x % n)] ?? 0) + 0.5) / levels;
      // Ink where the image is darker than the threshold.
      if (v < threshold) bytes[i >> 3] = (bytes[i >> 3] ?? 0) | (0x80 >> (i & 7));
    }
  }
  return { v: 1, w, h, b: toBase64(bytes) };
}

export function decodePreview(p: Preview, invert = false): Bitmap {
  const bytes = fromBase64(p.b);
  const out = bitmap(p.w, p.h);
  for (let i = 0; i < p.w * p.h; i++) {
    const bit = ((bytes[i >> 3] ?? 0) >> (7 - (i & 7))) & 1;
    out.bits[i] = invert ? bit ^ 1 : bit;
  }
  return out;
}

/** Size of the JSON payload in bytes, which is what the budget is about. */
export function payloadBytes(p: Preview): number {
  return new TextEncoder().encode(JSON.stringify(p)).length;
}

/**
 * Mask URL for a preview: an SVG of one path, one unit per cell, stretched by
 * mask-size to whole-CSS-pixel cells (see previewLayout).
 * `invert` draws the light parts instead; the dark theme uses it so ink-coloured
 * (light) pixels sit where the image is light, keeping the preview a positive.
 */
export function previewMaskUrl(p: Preview, invert = false): string {
  const b = decodePreview(p, invert);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${b.w}" height="${b.h}" viewBox="0 0 ${b.w} ${b.h}" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${bitmapPath(b)}"/></svg>`;
  return svgDataUrl(svg);
}

export interface PreviewLayout {
  /** CSS pixels per preview cell, a whole number. */
  cell: number;
  width: number;
  height: number;
  /** Offset inside the box, whole CSS pixels (may be negative: the preview covers the box). */
  left: number;
  top: number;
}

/**
 * Covers a box with the preview using a whole number of CSS pixels per cell,
 * centred on whole pixels, so cell edges never land between pixels.
 */
export function previewLayout(p: Preview, boxW: number, boxH: number): PreviewLayout {
  const cell = Math.max(1, Math.ceil(Math.max(boxW / p.w, boxH / p.h)));
  const width = p.w * cell;
  const height = p.h * cell;
  return { cell, width, height, left: Math.floor((boxW - width) / 2), top: Math.floor((boxH - height) / 2) };
}

export function previewMaskDeclarations(p: Preview, boxW: number, boxH: number, invert = false): Record<string, string> {
  const l = previewLayout(p, boxW, boxH);
  return {
    "mask-image": `url("${previewMaskUrl(p, invert)}")`,
    "mask-size": `${l.width}px ${l.height}px`,
    "mask-position": `${l.left}px ${l.top}px`,
    "mask-repeat": "no-repeat",
  };
}

