// Settings → Tags on the mock core: libraries given whole whose tags carry the board's counts
// (round 16, R16-2, b2.py). Every tag is on real saves, so a delete and its Undo act on them.
import type { GivenLibrary } from "@squurl/core-mock";

/** The board's tags with how many saves carry each. */
const BOARD: [string, number][] = [
  ["poster", 212],
  ["type", 188],
  ["blue", 164],
  ["interiors", 121],
  ["grid", 97],
  ["motion", 84],
  ["summer", 61],
  ["serif", 58],
  ["ceramics", 40],
  ["packaging", 33],
  ["orange", 29],
  ["brutalist", 21],
  ["wayfinding", 17],
  ["dusk", 12],
  ["kerning", 9],
];

/** What finding "ty" shows on the board, beside "type". */
const TY: [string, number][] = [
  ["typeface specimens", 26],
  ["typography", 19],
  ["type on photo", 4],
];

/** Odd names (w11): punctuation, other scripts, marks, the longest and the shortest. */
export const ODD_TAGS: [string, number][] = [
  ["C++ & “quotes” / 2026", 14],
  ["mid-century Scandinavian furniture showroom lighting references for the spring campaign", 11],
  ["東京タワー", 8],
  ["ready-for-review", 6],
  ["ÉTÉ — naïve", 3],
  ["x", 1],
];

/** A 100-character name, the contract's longest. */
export const LONGEST_TAG = `${"long name ".repeat(9)}long name.`;

/**
 * Quiet names for the rest of the 412, none holding "ty", each on 1 to 8 saves (under the board's
 * last row), so Most used opens on the board's list and "ty" finds exactly four.
 */
function filler(count: number): [string, number][] {
  const words = ["moodboard", "sketch", "ref", "palette", "studio", "shelf", "lamp", "archive"];
  return Array.from({ length: count }, (_, i) => [
    `${words[i % words.length]} ${String(i + 1).padStart(3, "0")}`,
    1 + (i % 8),
  ]);
}

/** A library whose saves carry the given tags: the first n saves carry a tag on n saves. */
function libraryOf(tags: readonly [string, number][]): GivenLibrary {
  const most = Math.max(1, ...tags.map(([, n]) => n));
  const start = Date.UTC(2026, 10, 1);
  return {
    collections: [],
    items: Array.from({ length: most }, (_, i) => ({
      title: `Save ${i + 1}`,
      addedAt: start + i * 60_000,
      width: 1200,
      height: 900,
      tags: tags.filter(([, n]) => i < n).map(([name]) => name),
    })),
  };
}

/** many: the board's list among 412; find: the same with what "ty" finds; odd: w11's names. */
export type TagsFixture = "many" | "find" | "odd" | "few";

export function tagsLibrary(fixture: TagsFixture): GivenLibrary {
  if (fixture === "odd") {
    return libraryOf([...ODD_TAGS, ...BOARD.slice(0, 6), [LONGEST_TAG, 2]]);
  }
  if (fixture === "few") return libraryOf(BOARD.slice(0, 3));
  const named = fixture === "find" ? [...BOARD, ...TY] : BOARD;
  return libraryOf([...named, ...filler(412 - named.length)]);
}
