// Pictures of a color (contract 0.22.0; packages/api/README.md, "Pictures of a color"): the
// CIEDE2000 distance between two colors' CIELAB, worked out from the hex as the Swift extractor
// converts (native/Sources/SquurlIngest/Palette.swift), and the fixed OKLab bins of
// `library.colors`. Both cores give one answer from the same steps.
import { channels, type Lab, oklab, read } from "@squurl/api/color-order";
import {
  COLOR_MATCH_DISTANCE,
  COLOR_MATCH_MIN_SHARE,
  LIBRARY_COLORS_MAX,
} from "@squurl/api/limits";
import type { PaletteEntry } from "@squurl/api/types";

export type { Lab };

/** CIELAB (D65) from 0xRRGGBB, exactly as the extractor converts. */
export function lab(rgb: number): Lab {
  const [r, g, b] = channels(rgb);
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return { l: 116 * f(y) - 16, a: 500 * (f(x) - f(y)), b: 200 * (f(y) - f(z)) };
}

/** CIEDE2000 with kC = kH = 1, and kL = 1 unless given (Sharma, Wu and Dalal 2005). */
export function ciede2000(p: Lab, q: Lab, kL = 1): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const p7 = 25 ** 7;
  const cBar = (Math.hypot(p.a, p.b) + Math.hypot(q.a, q.b)) / 2;
  const g = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + p7)));
  const a1 = (1 + g) * p.a;
  const a2 = (1 + g) * q.a;
  const c1 = Math.hypot(a1, p.b);
  const c2 = Math.hypot(a2, q.b);
  const hue = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0;
    const h = (Math.atan2(b, a) * 180) / Math.PI;
    return h < 0 ? h + 360 : h;
  };
  const h1 = hue(p.b, a1);
  const h2 = hue(q.b, a2);
  const dL = q.l - p.l;
  const dC = c2 - c1;
  let dh = 0;
  if (c1 * c2 !== 0) {
    dh = h2 - h1;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(rad(dh / 2));
  const lBar = (p.l + q.l) / 2;
  const cBarP = (c1 + c2) / 2;
  let hBar = h1 + h2;
  if (c1 * c2 !== 0) {
    if (Math.abs(h1 - h2) <= 180) hBar = (h1 + h2) / 2;
    else if (h1 + h2 < 360) hBar = (h1 + h2 + 360) / 2;
    else hBar = (h1 + h2 - 360) / 2;
  }
  const t =
    1 -
    0.17 * Math.cos(rad(hBar - 30)) +
    0.24 * Math.cos(rad(2 * hBar)) +
    0.32 * Math.cos(rad(3 * hBar + 6)) -
    0.2 * Math.cos(rad(4 * hBar - 63));
  const dTheta = 30 * Math.exp(-(((hBar - 275) / 25) ** 2));
  const rc = 2 * Math.sqrt(cBarP ** 7 / (cBarP ** 7 + p7));
  const sl = 1 + (0.015 * (lBar - 50) ** 2) / Math.sqrt(20 + (lBar - 50) ** 2);
  const sc = 1 + 0.045 * cBarP;
  const sh = 1 + 0.015 * cBarP * t;
  const rt = -Math.sin(rad(2 * dTheta)) * rc;
  const [x, y, z] = [dL / (kL * sl), dC / sc, dH / sh];
  return Math.sqrt(x * x + y * y + z * z + rt * y * z);
}

/** The distance a color match reads: CIEDE2000 between the two hexes, rounded to one decimal. */
export function colorDistance(picked: number, entry: number, kL = 1): number {
  return Math.round(ciede2000(lab(picked), lab(entry), kL) * 10) / 10;
}

/**
 * Where each name of a color begins, in degrees of hue, and the least strength a color of it has:
 * red, orange, yellow, green, teal, blue, violet and pink, which goes on past 360 to red.
 */
const NAMES = [
  [14, 100],
  [34, 115],
  [78, 120],
  [110, 55],
  [172, 50],
  [235, 65],
  [276, 70],
  [340, 70],
] as const;

export interface NamedColor {
  /** Its place in NAMES; null for a color too weak to have a name. */
  name: number | null;
  /** How much it is a color: its strength past gray, wood and skin, times its brightness. */
  vivid: number;
  hue: number;
  strong: number;
}

/** What a person would call a color, in whole numbers, as the order by color reads one. */
export function named(color: number): NamedColor {
  const { hue, strong } = read(color);
  const at = NAMES.findLastIndex(([from]) => from <= hue);
  const name = at < 0 ? NAMES.length - 1 : at;
  const least = (NAMES[name] as (typeof NAMES)[number])[1];
  if (strong < least) return { name: null, vivid: 0, hue, strong };
  const bright = Math.max(color >> 16, (color >> 8) & 255, color & 255);
  return { name, vivid: Math.floor(((2 * strong - least) * bright) / 256), hue, strong };
}

/** A palette's vivid color: its most vivid entry, the first of equals; a gray palette has none. */
export function vividEntry(palette: readonly PaletteEntry[] | undefined): PaletteEntry | undefined {
  let most = 0;
  let found: PaletteEntry | undefined;
  for (const entry of palette ?? []) {
    const { vivid } = named(entry.color);
    if (vivid > most) [most, found] = [vivid, entry];
  }
  return found;
}

/** Hues this near to each other, in degrees, go for the same on either side of a name's beginning. */
const SAME_HUE = 6;

/** Whether somebody who asks for `picked` means a color like `entry`: by its name, not its shade. */
export function sameName(picked: number, entry: number): boolean {
  const [a, b] = [named(picked), named(entry)];
  if (a.name === null || b.name === null || b.strong > 2 * a.strong) return false;
  const apart = Math.abs(a.hue - b.hue);
  return a.name === b.name || Math.min(apart, 360 - apart) <= SAME_HUE;
}

export interface ColorMatch {
  distance: number;
  share: number;
  /** Found only by its vivid color: such pictures come after all the others. */
  vivid?: true;
}

/**
 * The entry that makes a palette match the picked color: the nearest of those covering at least
 * COLOR_MATCH_MIN_SHARE, within COLOR_MATCH_DISTANCE; among equally near, the larger share. Without
 * one, the palette's vivid color, whatever its share: when it goes by the picked color's name and is
 * within the same distance with lightness counted half. Undefined when nothing matches (or there is
 * no palette).
 */
export function colorMatch(
  palette: readonly PaletteEntry[] | undefined,
  picked: number,
): ColorMatch | undefined {
  let best: ColorMatch | undefined;
  for (const { color, share } of palette ?? []) {
    if (share < COLOR_MATCH_MIN_SHARE) continue;
    const distance = colorDistance(picked, color);
    if (distance > COLOR_MATCH_DISTANCE) continue;
    if (!best || distance < best.distance || (distance === best.distance && share > best.share)) {
      best = { distance, share };
    }
  }
  if (best) return best;
  const entry = vividEntry(palette);
  if (!entry || !sameName(picked, entry.color)) return undefined;
  const distance = colorDistance(picked, entry.color, 2);
  if (distance > COLOR_MATCH_DISTANCE) return undefined;
  return { distance, share: entry.share, vivid: true };
}

/** OKLab back to 0xRRGGBB, clamped in linear light. */
export function rgbFromOklab(p: Lab): number {
  const l = (p.l + 0.3963377774 * p.a + 0.2158037573 * p.b) ** 3;
  const m = (p.l - 0.1055613458 * p.a - 0.0638541728 * p.b) ** 3;
  const s = (p.l - 0.0894841775 * p.a - 1.291485548 * p.b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return lin
    .map((v) => {
      const c = Math.min(1, Math.max(0, v));
      const e = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(e * 255);
    })
    .reduce((acc, c) => (acc << 8) | c, 0);
}

/**
 * The fixed bin of a color, 0 to 40: chroma under 0.04 is neutral, in five lightness bands
 * (0 to 4); the rest is 5 + hue sector (twelve of 30 degrees) × 3 + lightness band (three).
 */
export function colorBin(rgb: number): number {
  const { l, a, b } = oklab(rgb);
  if (Math.hypot(a, b) < 0.04) return l < 0.3 ? 0 : l < 0.5 ? 1 : l < 0.7 ? 2 : l < 0.85 ? 3 : 4;
  let hue = (Math.atan2(b, a) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  const band = l < 0.45 ? 0 : l < 0.7 ? 1 : 2;
  return 5 + Math.min(11, Math.floor(hue / 30)) * 3 + band;
}

/**
 * The library's most common colors from its pictures' palettes: every entry weighs its share in
 * its bin; a bin's color is its entries' share-weighted mean in OKLab; `items` counts the
 * pictures with an entry of COLOR_MATCH_MIN_SHARE or more in it, or their vivid color, however small.
 * The heaviest bins with at least one such picture, at most LIBRARY_COLORS_MAX, equal weights in bin
 * order.
 */
export function libraryColors(
  palettes: Iterable<readonly PaletteEntry[]>,
): { color: number; items: number }[] {
  const bins = Array.from({ length: 41 }, (_, bin) => ({
    bin,
    l: 0,
    a: 0,
    b: 0,
    weight: 0,
    items: 0,
  }));
  for (const palette of palettes) {
    const counted = new Set<number>();
    const vivid = vividEntry(palette);
    for (const entry of palette) {
      const { color, share } = entry;
      const bin = colorBin(color);
      const into = bins[bin] as (typeof bins)[number];
      const ok = oklab(color);
      into.l += ok.l * share;
      into.a += ok.a * share;
      into.b += ok.b * share;
      into.weight += share;
      if ((share >= COLOR_MATCH_MIN_SHARE || entry === vivid) && !counted.has(bin)) {
        counted.add(bin);
        into.items++;
      }
    }
  }
  return bins
    .filter((x) => x.items > 0)
    .sort((x, y) => y.weight - x.weight || x.bin - y.bin)
    .slice(0, LIBRARY_COLORS_MAX)
    .map((x) => ({
      color: rgbFromOklab({ l: x.l / x.weight, a: x.a / x.weight, b: x.b / x.weight }),
      items: x.items,
    }));
}
