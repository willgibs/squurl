// The order `by_color` (contract 1.1.0; README.md, "By color"): a picture's place among all, a whole
// number worked out from its palette alone. Every step after `read` is in whole numbers, and no
// color lies near an edge of `read`'s rounding, so both cores give one answer. The mock core orders
// by it, and the interface paints with the color it finds.
import type { PaletteEntry } from "../generated/types.gen.ts";

export interface Lab {
  l: number;
  a: number;
  b: number;
}

const linear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** Red, green and blue of 0xRRGGBB in linear light. */
export const channels = (rgb: number): [number, number, number] => [
  linear((rgb >> 16) & 255),
  linear((rgb >> 8) & 255),
  linear(rgb & 255),
];

/** OKLab (Björn Ottosson) from 0xRRGGBB. */
export function oklab(rgb: number): Lab {
  const [r, g, b] = channels(rgb);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** The families, in their order; `none` is for what has no palette. */
export const COLOR_FAMILIES = [
  "pink",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "violet",
  "warm",
  "plain",
  "none",
] as const;
export type ColorFamily = (typeof COLOR_FAMILIES)[number];

/**
 * Where each family of hues begins, in degrees: pink (which goes on past 360 to the next), red,
 * orange, yellow, green, teal, blue, violet.
 */
const FAMILIES = [345, 18, 48, 78, 112, 165, 215, 275] as const;
/** The quiet families after them: browns to creams, then whites to blacks. */
const WARM = FAMILIES.length;
const PLAIN = WARM + 1;
/** Places in one family: lightness 0 to 1000. */
const PLACES = 1001;
/** The place of an item with no palette: after every picture. */
export const NO_COLOR = (PLAIN + 1) * PLACES;

/** Hues this far apart, in degrees, or further do not add to each other. */
const NEAR = 45;
/** The pull a color needs to stand out, in `pull`'s units times `NEAR`. */
const STANDS_OUT = 67_500_000;
/** On a picture at least this light, a color with less than this share is only a touch of it. */
const LIGHT = 650;
const TOUCH = 100;

export interface ReadColor {
  /** Thousandths of OKLab's L, of its chroma and of its b. */
  light: number;
  strong: number;
  yellow: number;
  /** Whole degrees, 0 to 359; without meaning for a gray. */
  hue: number;
}

const round = (v: number) => Math.floor(v + 0.5);

/** A color in the whole numbers the order goes by. */
export function read(color: number): ReadColor {
  const { l, a, b } = oklab(color);
  const hue = (Math.atan2(b, a) * 180) / Math.PI;
  return {
    light: round(l * 1000),
    strong: round(Math.hypot(a, b) * 1000),
    yellow: round(b * 1000),
    hue: Math.floor(hue < 0 ? hue + 360 : hue) % 360,
  };
}

/** The strength a color of this hue has while it still passes for gray, wood, skin or paper. */
function plainStrength({ hue, light }: ReadColor): number {
  if (hue < 25 || hue >= 110) return 20;
  return hue >= 50 && light > 620 ? 70 : 45;
}

/** How much an entry draws the eye: its strength past plain, less when nearly black, by its share. */
function pull(entry: ReadColor, share: number): number {
  const strong = Math.max(0, entry.strong - plainStrength(entry));
  const seen = Math.min(200, Math.max(0, entry.light - 120));
  return strong * seen * round(10 * share ** 0.7);
}

const apart = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** What the order goes by in a palette: its family, its lightness, and the entries that gave both. */
function judge(palette: readonly PaletteEntry[]) {
  const entries = palette.map(({ color, share }) => {
    const seen = read(color);
    return { ...seen, share, pull: pull(seen, share) };
  });
  const shares = entries.reduce((sum, e) => sum + e.share, 0);
  const light = Math.floor(entries.reduce((sum, e) => sum + e.light * e.share, 0) / shares);
  const yellow = Math.floor(entries.reduce((sum, e) => sum + e.yellow * e.share, 0) / shares);

  // The hue with the most pull, its own and that of the hues near it; among equals the first entry's.
  const colored = entries.filter((e) => e.pull > 0);
  let most = 0;
  let hue = 0;
  for (const entry of colored) {
    const sum = colored.reduce(
      (all, e) => all + e.pull * Math.max(0, NEAR - apart(entry.hue, e.hue)),
      0,
    );
    if (sum > most) {
      most = sum;
      hue = entry.hue;
    }
  }
  const covers = colored.reduce((sum, e) => sum + (apart(hue, e.hue) < NEAR ? e.share : 0), 0);

  let family: number;
  if (most < STANDS_OUT || (light >= LIGHT && covers < TOUCH)) family = yellow >= 14 ? WARM : PLAIN;
  else family = hue >= FAMILIES[0] ? 0 : FAMILIES.findLastIndex((start, i) => !i || hue >= start);
  return { family, light, hue, entries };
}

/** A palette's place, the smallest first; an empty or missing one has `NO_COLOR`. */
export function colorPlace(palette: readonly PaletteEntry[] | undefined): number {
  if (!palette?.length) return NO_COLOR;
  const { family, light } = judge(palette);
  // From light to dark in the first family, back in the next, and so on, so that neighbors meet;
  // the browns go to the creams, and the whites to the blacks.
  const falling = family === PLAIN || (family !== WARM && family % 2 === 0);
  return family * PLACES + (falling ? 1000 - light : light);
}

export interface ShownColor {
  family: ColorFamily;
  /** The whole picture's lightness, in thousandths. */
  light: number;
  color: Lab;
}

/**
 * The color a picture stands for in the order: of its family's hues the one that draws the eye most,
 * as it is in the picture; for a quiet picture the mean of its whole palette. Null without a palette.
 */
export function shownColor(palette: readonly PaletteEntry[] | undefined): ShownColor | null {
  if (!palette?.length) return null;
  const { family, light, hue, entries } = judge(palette);
  const name = COLOR_FAMILIES[family] ?? "none";
  if (family >= WARM) {
    const sum = { l: 0, a: 0, b: 0 };
    let shares = 0;
    for (const { color, share } of palette) {
      const { l, a, b } = oklab(color);
      sum.l += l * share;
      sum.a += a * share;
      sum.b += b * share;
      shares += share;
    }
    return {
      family: name,
      light,
      color: { l: sum.l / shares, a: sum.a / shares, b: sum.b / shares },
    };
  }
  let best = 0;
  let most = -1;
  entries.forEach((e, i) => {
    const weight = e.pull * Math.max(0, NEAR - apart(hue, e.hue));
    if (weight > most) [best, most] = [i, weight];
  });
  return { family: name, light, color: oklab((palette[best] as PaletteEntry).color) };
}
