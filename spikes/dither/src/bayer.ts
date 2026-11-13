import { type Bitmap, bitmap, bitmapSvg, svgDataUrl } from "./bitmap.ts";
import { bitmapPngUrl } from "./png.ts";

export type BayerSize = 2 | 4 | 8;

/** One art pixel in CSS pixels. Brand constant. */
export const ART_PX = 2;

const cache = new Map<BayerSize, Uint8Array>();

/**
 * The classic recursive Bayer index matrix, row-major, values 0 .. n*n-1.
 *   M(2n)[y][x] = 4 * M(n)[y mod n][x mod n] + M(2)[y div n][x div n]
 */
export function bayer(n: BayerSize): Uint8Array {
  const hit = cache.get(n);
  if (hit) return hit;
  let m = Uint8Array.of(0, 2, 3, 1);
  let size = 2;
  while (size < n) {
    const s2 = size * 2;
    const out = new Uint8Array(s2 * s2);
    for (let y = 0; y < s2; y++) {
      for (let x = 0; x < s2; x++) {
        const inner = m[(y % size) * size + (x % size)] ?? 0;
        const quad = [0, 2, 3, 1][Math.floor(y / size) * 2 + Math.floor(x / size)] ?? 0;
        out[y * s2 + x] = 4 * inner + quad;
      }
    }
    m = out;
    size = s2;
  }
  cache.set(n, m);
  return m;
}

/**
 * Threshold tile: cell is on when its Bayer index is below `level`.
 * level 0 is empty, level n*n is solid. Levels are nested: every cell on at
 * level k is also on at level k+1, which is what makes the stepped reveals read
 * as "more pixels arriving" rather than flicker.
 */
export function thresholdBitmap(n: BayerSize, level: number): Bitmap {
  const m = bayer(n);
  const b = bitmap(n, n);
  for (let i = 0; i < n * n; i++) b.bits[i] = (m[i] ?? 0) < level ? 1 : 0;
  return b;
}

export interface MaskTile {
  /** data: URL of an SVG, black where the mask is opaque. */
  url: string;
  /** Tile size in CSS pixels. */
  width: number;
  height: number;
  /** Suggested mask-repeat. */
  repeat: "repeat" | "repeat-x" | "repeat-y";
  /** Suggested mask-position (fades anchor to their opaque edge). */
  position: string;
}

export type TileFormat = "svg" | "png";

export interface TileEncoding {
  /** "png" is a raster at device resolution (fast in WebKit); "svg" scales anywhere. */
  format?: TileFormat;
  /** Device pixels per CSS pixel, for "png". Default devicePixelRatio, else 2. */
  deviceScale?: number;
}

/** What installKit() last chose; runtime pieces (the dissolve) follow it. */
export const kitSettings: { artPx?: number } & TileEncoding = {};

/** Encodes a tile bitmap as a data URL in the requested format. */
export function tileUrl(b: Bitmap, artPx: number, enc: TileEncoding = {}): string {
  if (enc.format === "png") {
    const scale = enc.deviceScale ?? (typeof devicePixelRatio === "number" ? devicePixelRatio : 2);
    return bitmapPngUrl(b, Math.max(1, Math.round(artPx * scale)));
  }
  return svgDataUrl(bitmapSvg(b, artPx));
}

export function thresholdTile(n: BayerSize, level: number, artPx = ART_PX, enc: TileEncoding = {}): MaskTile {
  const b = thresholdBitmap(n, level);
  return {
    url: tileUrl(b, artPx, enc),
    width: n * artPx,
    height: n * artPx,
    repeat: "repeat",
    position: "0 0",
  };
}

export type FadeDirection = "up" | "down" | "left" | "right";

export interface FadeOptions {
  /** Length of the fade in art pixels. */
  length: number;
  /** The direction the fade travels: "down" is solid at the top, clear at the bottom. */
  direction: FadeDirection;
  n?: BayerSize;
  artPx?: number;
  /** Density at the solid end and at the clear end, 0..1. Defaults 1 and 0. */
  from?: number;
  to?: number;
}

/**
 * A strip that steps through the threshold levels across `length` art pixels.
 * Use as a repeating mask over any token colour (shadows) or over content
 * (scroll-edge fades).
 */
export function fadeBitmap(o: FadeOptions): Bitmap {
  const n = o.n ?? 4;
  const levels = n * n;
  const from = o.from ?? 1;
  const to = o.to ?? 0;
  const m = bayer(n);
  const vertical = o.direction === "up" || o.direction === "down";
  const w = vertical ? n : o.length;
  const h = vertical ? o.length : n;
  const b = bitmap(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // t runs 0 at the solid end to 1 at the clear end.
      const along = vertical ? y : x;
      const reversed = o.direction === "up" || o.direction === "left";
      const i = reversed ? o.length - 1 - along : along;
      const t = (i + 0.5) / o.length;
      const density = from + (to - from) * t;
      const level = Math.round(density * levels);
      b.bits[y * w + x] = (m[(y % n) * n + (x % n)] ?? 0) < level ? 1 : 0;
    }
  }
  return b;
}

export function fadeStrip(o: FadeOptions): MaskTile {
  const artPx = o.artPx ?? ART_PX;
  const b = fadeBitmap(o);
  const vertical = o.direction === "up" || o.direction === "down";
  const position = { down: "0 0", up: "0 100%", right: "0 0", left: "100% 0" }[o.direction];
  return {
    url: svgDataUrl(bitmapSvg(b, artPx)),
    width: b.w * artPx,
    height: b.h * artPx,
    repeat: vertical ? "repeat-x" : "repeat-y",
    position,
  };
}

/** Inline style declarations that apply a tile as a mask. */
export function maskDeclarations(t: MaskTile): Record<string, string> {
  return {
    "mask-image": `url("${t.url}")`,
    "mask-size": `${t.width}px ${t.height}px`,
    "mask-repeat": t.repeat,
    "mask-position": t.position,
    "mask-mode": "alpha",
  };
}

export function applyMask(el: HTMLElement | SVGElement, t: MaskTile): void {
  for (const [k, v] of Object.entries(maskDeclarations(t))) el.style.setProperty(k, v);
}

/**
 * A stylesheet fragment that exposes every threshold level as a custom property:
 *   --sq-dither-4-0 ... --sq-dither-4-16  (url values)
 * so components write `mask-image: var(--sq-dither-4-8)` and pick colour from tokens.
 */
export function thresholdCustomProperties(n: BayerSize = 4, artPx = ART_PX, prefix = "--sq-dither", enc: TileEncoding = {}): string {
  let css = `${prefix}-${n}-size: ${n * artPx}px;`;
  for (let level = 0; level <= n * n; level++) {
    css += `${prefix}-${n}-${level}: url("${thresholdTile(n, level, artPx, enc).url}");`;
  }
  return css;
}
