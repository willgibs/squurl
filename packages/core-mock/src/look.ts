// What a picture looks like, read from its pixels: its average color, its palette, and enough of its
// colors, their places and its lines to tell which pictures look alike. The Mac's core reads far more
// with the Mac's own means; this is for a library that is only in a browser's tab, and for what a
// visitor adds to the samples there. Pure: whoever has a picture draws it small and hands it over.
import { type Lab, oklab } from "@squurl/api/color-order";
import type { PaletteEntry } from "@squurl/api/types";

export interface Look {
  /** The average of the whole picture. */
  color: number;
  palette: PaletteEntry[];
  /** For `apart`: nothing else reads it. */
  marks: Float32Array;
}

/** A picture drawn small: four bytes a pixel. About this many pixels on its longer side do. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}
export const LOOK_SIDE = 48;

/** Colors nearer than this in OKLab are one color of a palette, and so many are the most it has. */
const ONE_COLOR = 0.1;
const MOST_COLORS = 6;
/** A color with less of the picture than this, in thousandths, is not in its palette. */
const LEAST_SHARE = 15;
/** The picture is looked at in so many fields each way. */
const FIELDS = 5;
/** Directions of its lines, in each quarter of it. */
const WAYS = 6;
/** How much the colors by themselves, their places and the lines count. */
const WEIGHTS = { colors: 1, places: 1.1, lines: 0.7 };

const add = (sum: number[], values: readonly number[]) => {
  for (const [k, v] of values.entries()) sum[k] = (sum[k] as number) + v;
};
const near = (a: Lab, b: Lab) => Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);

/** Its colors, from the one with the most of the picture down. */
function paletteOf(counts: Map<number, number[]>, count: number): PaletteEntry[] {
  const groups: { sum: number[]; lab: Lab }[] = [];
  const bins = [...counts.values()].sort((a, b) => (b[3] as number) - (a[3] as number));
  const rgbOf = ([r = 0, g = 0, b = 0, n = 1]: number[]) =>
    (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n);
  for (const bin of bins) {
    const lab = oklab(rgbOf(bin));
    let best: (typeof groups)[number] | undefined;
    for (const group of groups)
      if (!best || near(group.lab, lab) < near(best.lab, lab)) best = group;
    if (best && near(best.lab, lab) < ONE_COLOR) {
      best.sum = best.sum.map((v, i) => v + (bin[i] as number));
      best.lab = oklab(rgbOf(best.sum));
    } else groups.push({ sum: [...bin], lab });
  }
  const kept = groups
    .sort((a, b) => (b.sum[3] as number) - (a.sum[3] as number))
    .filter(({ sum }, i) => i === 0 || (sum[3] as number) * 1000 >= LEAST_SHARE * count)
    .slice(0, MOST_COLORS);
  const all = kept.reduce((n, { sum }) => n + (sum[3] as number), 0);
  const palette = kept.map(({ sum }) => ({
    color: rgbOf(sum),
    share: Math.max(1, Math.round(((sum[3] as number) / all) * 1000)),
  }));
  // The shares are of a thousand, whatever was rounded.
  (palette[0] as PaletteEntry).share += 1000 - palette.reduce((n, { share }) => n + share, 0);
  return palette;
}

/** One part of the marks, at length `weight`. */
function part(values: number[], weight: number): number[] {
  const length = Math.hypot(...values);
  return values.map((v) => (length > 0 ? (v / length) * weight : 0));
}

export function lookAt({ data, width, height }: Pixels): Look {
  const count = width * height;
  const counts = new Map<number, number[]>();
  const mean = [0, 0, 0];
  const light = new Float32Array(count);
  const fields = Array.from({ length: FIELDS * FIELDS }, () => [0, 0, 0, 0]);
  for (let i = 0; i < count; i++) {
    // What is clear lies on white.
    const clear = 255 - (data[i * 4 + 3] as number);
    const [r = 0, g = 0, b = 0] = [0, 1, 2].map((k) =>
      Math.round(((data[i * 4 + k] as number) * (255 - clear)) / 255 + clear),
    );
    add(mean, [r, g, b]);
    light[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bin = counts.get(key);
    if (bin) add(bin, [r, g, b, 1]);
    else counts.set(key, [r, g, b, 1]);
    const x = Math.floor(((i % width) * FIELDS) / width);
    const y = Math.floor((Math.floor(i / width) * FIELDS) / height);
    const field = fields[y * FIELDS + x] as number[];
    add(field, [r, g, b, 1]);
  }
  const palette = paletteOf(counts, count);

  const lines = new Array<number>(4 * WAYS).fill(0);
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const at = (dx: number, dy: number) => light[(y + dy) * width + x + dx] as number;
      const [gx, gy] = [at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)];
      const way = Math.floor(((Math.atan2(gy, gx) / Math.PI + 1) % 1) * WAYS) % WAYS;
      const quarter = (y * 2 >= height ? 2 : 0) + (x * 2 >= width ? 1 : 0);
      const k = quarter * WAYS + way;
      lines[k] = (lines[k] as number) + Math.hypot(gx, gy);
    }

  // Gray lies in the middle, so that a color and none are as unlike as two colors are.
  const placed = fields.flatMap(([r = 0, g = 0, b = 0, n = 0]) => {
    if (n === 0) return [0, 0, 0];
    const lab = oklab((Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n));
    return [lab.l - 0.6, lab.a * 3, lab.b * 3];
  });
  const hues = new Array<number>(14).fill(0);
  for (const { color, share } of palette) {
    const { l, a, b } = oklab(color);
    const chroma = Math.hypot(a, b);
    const vivid = Math.min(1, chroma / 0.09);
    const turn = ((Math.atan2(b, a) / (2 * Math.PI) + 1) % 1) * 10;
    const from = Math.floor(turn);
    for (const [k, w] of [
      [from % 10, 1 - (turn - from)],
      [(from + 1) % 10, turn - from],
      [10 + Math.min(3, Math.floor(l * 4)), 0],
    ] as const) {
      const own = k < 10 ? share * vivid * w : share * (1 - vivid);
      hues[k] = (hues[k] as number) + own;
    }
  }
  const [r = 0, g = 0, b = 0] = mean.map((v) => Math.round(v / count));
  return {
    color: (r << 16) | (g << 8) | b,
    palette,
    marks: Float32Array.from([
      ...part(hues, WEIGHTS.colors),
      ...part(placed, WEIGHTS.places),
      ...part(lines, WEIGHTS.lines),
    ]),
  };
}

const times = (a: Float32Array, b: Float32Array) =>
  a.reduce((sum, v, i) => sum + v * (b[i] as number), 0);
/** How far apart two pictures look: from 0, for the same one, to 2. */
export function apart(
  { marks: a }: Pick<Look, "marks">,
  { marks: b }: Pick<Look, "marks">,
): number {
  const whole = Math.sqrt(times(a, a) * times(b, b));
  return whole > 0 ? Math.min(2, Math.max(0, 1 - times(a, b) / whole)) : 0;
}

/**
 * The pictures one after the other so that each lies by what looks like it, for the order
 * `by_likeness`: from the one that is least like the others always on to the nearest, and then every
 * stretch turned round that comes out shorter so. `far` gives how far apart two of `count` look.
 */
export function walk(count: number, far: (a: number, b: number) => number): number[] {
  if (count === 0) return [];
  const all = Array.from({ length: count }, (_, i) => i);
  const alone = (i: number) => all.reduce((sum, j) => sum + far(i, j), 0);
  const first = all.reduce((a, b) => (alone(b) > alone(a) ? b : a), 0);
  const left = new Set(all);
  left.delete(first);
  const way = [first];
  while (left.size > 0) {
    const from = way.at(-1) as number;
    let next = -1;
    for (const i of left) if (next < 0 || far(from, i) < far(from, next)) next = i;
    left.delete(next);
    way.push(next);
  }
  const step = (a: number | undefined, b: number | undefined) =>
    a === undefined || b === undefined ? 0 : far(a, b);
  for (let round = 0, better = true; better && round < 30; round++) {
    better = false;
    for (let i = 1; i < count - 1; i++)
      for (let j = i + 1; j < count; j++) {
        const [a, b, c, d] = [way[i - 1], way[i], way[j], way[j + 1]];
        if (step(a, c) + step(b, d) + 1e-9 >= step(a, b) + step(c, d)) continue;
        way.splice(i, j - i + 1, ...way.slice(i, j + 1).reverse());
        better = true;
      }
  }
  return way;
}
