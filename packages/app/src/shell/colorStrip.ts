// The strip at the grid's edge in the order by color, without its drawing: which saves are asked
// for their colors, the ribbon those colors make, and where a color begins.
import type { ColorFamily, Lab, ShownColor } from "@squurl/api/color-order";

/** The most saves whose palettes are read, spread evenly over the order; fewer are all read. */
export const SAMPLES = 200;
/** The ribbon's colors from top to bottom, one every few points of a window's height. */
export const STEPS = 200;

/** Which of `count` rows are read. */
export function sampled(count: number): number[] {
  if (count <= SAMPLES) return Array.from({ length: count }, (_, i) => i);
  return Array.from({ length: SAMPLES }, (_, i) => Math.floor(((i + 0.5) * count) / SAMPLES));
}

/** A save that was read: where its card stands, and its color, null without a palette. */
export interface Sample {
  y: number;
  h: number;
  shown: ShownColor | null;
}

/**
 * The colors from top to end of a strip on which the samples have their places: at each step those of the cards that stand there,
 * mixed, the strong ones for more, so that a line of pictures keeps the color it is there for.
 * Null where what stands there has no color, undefined where no save was read.
 */
export function ribbon(samples: readonly Sample[], length: number): (Lab | null | undefined)[] {
  const sums = Array.from({ length: STEPS }, () => ({ l: 0, a: 0, b: 0, weight: 0, seen: false }));
  const step = length / STEPS;
  for (const { y, h, shown } of samples) {
    // A little past the card's own ends, so that one color goes over into the next.
    const from = y - step * 0.6;
    const to = y + h + step * 0.6;
    const last = Math.min(STEPS - 1, Math.floor(to / step));
    for (let k = Math.max(0, Math.floor(from / step)); k <= last; k++) {
      const sum = sums[k] as (typeof sums)[number];
      sum.seen = true;
      if (!shown) continue;
      const { l, a, b } = shown.color;
      const over = Math.min(to, (k + 1) * step) - Math.max(from, k * step);
      const weight = over * (0.03 + Math.hypot(a, b));
      sum.l += l * weight;
      sum.a += a * weight;
      sum.b += b * weight;
      sum.weight += weight;
    }
  }
  return sums.map((s) => {
    if (s.weight > 0) return { l: s.l / s.weight, a: s.a / s.weight, b: s.b / s.weight };
    return s.seen ? null : undefined;
  });
}

/** The ribbon as a CSS picture. What has no color is left clear, with an edge where it begins. */
export function ribbonImage(colors: readonly (Lab | null | undefined)[]): string {
  const stops: string[] = [];
  let before: Lab | null | undefined;
  colors.forEach((c, i) => {
    if (c === undefined) return;
    const at = `${(((i + 0.5) / colors.length) * 100).toFixed(2)}%`;
    const edge = `${((i / colors.length) * 100).toFixed(2)}%`;
    if (before !== undefined && (before === null) !== (c === null))
      stops.push(`${css(before)} ${edge}`, `${css(c)} ${edge}`);
    stops.push(`${css(c)} ${at}`);
    before = c;
  });
  return stops.length > 1 ? `linear-gradient(to bottom, ${stops.join(", ")})` : "none";
}

const css = (c: Lab | null) =>
  c ? `oklab(${c.l.toFixed(3)} ${c.a.toFixed(3)} ${c.b.toFixed(3)})` : "transparent";

const WORDS: Record<Exclude<ColorFamily, "warm" | "plain">, string> = {
  pink: "Pink",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  violet: "Purple",
  none: "No Color",
};

/** A color as a person says it. */
export function colorWord(shown: ShownColor | null): string {
  if (!shown) return WORDS.none;
  const { family, light } = shown;
  if (family === "warm") return light < 720 ? "Brown" : "Cream";
  if (family === "plain") return light >= 780 ? "White" : light >= 400 ? "Gray" : "Black";
  return WORDS[family];
}

export interface Stretch {
  word: string;
  /** Where it begins in the page. */
  y: number;
}

/** The colors one after another with where each begins, from samples in the page's order. */
export function stretches(samples: readonly Sample[]): Stretch[] {
  const found: Stretch[] = [];
  for (const s of samples) {
    const word = colorWord(s.shown);
    // Cards side by side are of a height or not: a color begins at its highest.
    const last = found.at(-1);
    if (last?.word === word) last.y = Math.min(last.y, s.y);
    else if (!found.some((f) => f.word === word)) found.push({ word, y: s.y });
  }
  return found;
}

/** The word for a height of the page: that of the save read nearest to it. */
export function wordAt(samples: readonly Sample[], y: number): string {
  let best: Sample | undefined;
  let least = Number.POSITIVE_INFINITY;
  for (const s of samples) {
    const away = Math.max(s.y - y, y - s.y - s.h, 0);
    if (away < least) [best, least] = [s, away];
  }
  return best ? colorWord(best.shown) : "";
}

/**
 * The handle on a strip of `length`, and the one map between the strip and the page that the ribbon,
 * the words, a press and a drag all go by: where the handle's middle stands on the strip, the
 * ribbon has the color of the middle of the window. The handle is never too small to take hold of,
 * so in a long page the first and the last window take as much of the strip as half of it.
 */
export function handle(length: number, view: number, page: number, least: number) {
  const height = Math.min(length, Math.max(least, Math.round((view / page) * length)));
  const map = (from: readonly number[], to: readonly number[]) => (v: number) => {
    const x = Math.min(from[3] as number, Math.max(0, v));
    const k = x < (from[1] as number) ? 0 : x < (from[2] as number) ? 1 : 2;
    const [a, b, c, d] = [from[k], from[k + 1], to[k], to[k + 1]] as [
      number,
      number,
      number,
      number,
    ];
    return b > a ? c + ((x - a) / (b - a)) * (d - c) : c;
  };
  const strip = [0, height / 2, length - height / 2, length];
  const paper = [0, view / 2, Math.max(view / 2, page - view / 2), Math.max(view, page)];
  return { height, toStrip: map(paper, strip), toPage: map(strip, paper) };
}
