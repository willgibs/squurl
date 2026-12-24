// What comes closest to a search that finds nothing (packages/api/README.md, "What comes closest").
// The Swift core takes the same steps (LibraryStore+Closest.swift);
// packages/api/conformance/closest-pairs.json holds the two equal.
import { CLOSEST_ENOUGH, CLOSEST_MAX, COLOR_MATCH_MIN_SHARE } from "@squurl/api/limits";
import { COLOR_WORDS, FILLER_WORDS } from "@squurl/api/search-words";
import { askedPhrases, groupWords, placeIn } from "@squurl/api/text-search";
import type { ClosestAnswer, PaletteEntry } from "@squurl/api/types";
import { colorDistance, colorMatch, named, vividEntry } from "./color.ts";

type Palette = readonly PaletteEntry[] | undefined;

const COLORS = new Map(COLOR_WORDS);
const FILLERS = new Set(FILLER_WORDS);
/** One letter or digit begins a word of nearly everything. */
const SINGLE = /^[a-z0-9]$/;
const PLURAL = /^[a-z]{2,}[a-rt-z]s$/;
/** A color's places come after every text's: a color the picture has, then its vivid color alone. */
const BY_COLOR = 6;
const BY_VIVID = 7;
/** How far a picture without colors is from any, in tenths. */
const FAR = 10_000;
/** How much further, in tenths, a color without a name is from one that has a name. */
const NAMELESS = 100;

/** An item as the rule reads it: its texts in the groups `best_match` goes by. */
export interface Candidate {
  id: string;
  addedAt: number;
  groups: (string | undefined)[][];
  palette: Palette;
}

export interface Closest<C> {
  /** In order; `keys` ascending and then the id descending are that order. */
  rows: { item: C; keys: number[] }[];
  says: ClosestAnswer;
}

/** How many numbers are in the keys of a row. */
export const CLOSEST_KEYS = 6;

function colorPlace(palette: Palette, color: number): number | null {
  const match = colorMatch(palette, color);
  return match ? (match.vivid ? BY_VIVID : BY_COLOR) : null;
}

/**
 * How far a picture is from a color, in tenths, however far that is: the nearest of its main colors
 * and its vivid one. Somebody who says a color with a name means its hue, so lightness counts half,
 * and a color that has no name, the gray of a wall, is further than it measures.
 */
function distance(palette: Palette, color: number): number {
  const vivid = vividEntry(palette);
  const hued = named(color).name !== null;
  let nearest = FAR;
  for (const entry of palette ?? []) {
    if (entry.share < COLOR_MATCH_MIN_SHARE && entry !== vivid) continue;
    const measured = Math.round(colorDistance(color, entry.color, hued ? 2 : 1) * 10);
    const plain = hued && named(entry.color).name === null;
    nearest = Math.min(nearest, measured + (plain ? NAMELESS : 0));
  }
  return nearest;
}

/** What is listed for `text`, which no item has every word of; null when none has any of them. */
export function closest<C extends Candidate>(text: string, items: readonly C[]): Closest<C> | null {
  const sought = askedPhrases(text)
    .filter(({ phrase }) => !FILLERS.has(phrase) && !SINGLE.test(phrase))
    .map((asked) => ({ ...asked, color: COLORS.get(asked.phrase) }));
  const texts = items.map((item) => groupWords(item.groups));
  /** For each word, its place in every item. */
  const places = sought.map(({ phrase, color }) => {
    const at = texts.map((words, i) =>
      color === undefined
        ? placeIn(phrase, words)
        : (placeIn(phrase, words, true) ?? colorPlace(items[i]?.palette, color)),
    );
    if (!PLURAL.test(phrase) || at.some((place) => place !== null)) return at;
    return texts.map((words) => placeIn(phrase.slice(0, -1), words, true));
  });
  const having = places.map((at) => at.filter((place) => place !== null).length);
  const found = items.flatMap((item, i) => {
    let [has, plain, sum, fewest, far] = [0, 0, 0, Number.POSITIVE_INFINITY, 0];
    for (const [w, { color }] of sought.entries()) {
      if (color !== undefined) far += distance(item.palette, color);
      const place = places[w]?.[i] ?? null;
      if (place === null) continue;
      has++;
      if (color === undefined) plain++;
      sum += place;
      fewest = Math.min(fewest, having[w] ?? 0);
    }
    if (has === 0) return [];
    return [{ i, item, has, keys: [-has, -plain, sum, fewest, far, -item.addedAt] }];
  });
  if (found.length === 0) return null;
  const words = sought.length;
  const most = Math.max(...found.map((row) => row.has));
  let least = words;
  if (most < words) {
    const listed = () => found.filter((row) => row.has >= least).length;
    least = Math.ceil(words / 2);
    while (least > 1 && listed() < CLOSEST_ENOUGH) least--;
  }
  const rows = found
    .filter((row) => row.has >= least)
    .sort((a, b) => {
      const at = a.keys.findIndex((key, k) => key !== b.keys[k]);
      if (at >= 0) return (a.keys[at] ?? 0) - (b.keys[at] ?? 0);
      return a.item.id < b.item.id ? 1 : -1;
    })
    .slice(0, most < words ? CLOSEST_MAX : undefined);
  const typed = (of: (w: number) => boolean) =>
    sought.filter((_, w) => of(w)).map((asked) => asked.typed);
  return {
    rows,
    says: {
      words,
      most,
      missing: typed((w) => having[w] === 0),
      colors: typed((w) => rows.some(({ i }) => (places[w]?.[i] ?? 0) >= BY_COLOR)),
    },
  };
}
