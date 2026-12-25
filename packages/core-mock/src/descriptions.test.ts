import { readFileSync } from "node:fs";
import { descriptionWords, holdsAddress } from "@squurl/api/description-words";
import { matchRank, queryWords, textMatches } from "@squurl/api/text-search";
import { expect, test } from "vitest";

const pairs = JSON.parse(
  readFileSync(new URL("../../api/conformance/description-pairs.json", import.meta.url), "utf8"),
) as {
  words: [string, string][];
  addresses: [string, boolean][];
  finds: [string, string, boolean][];
};

test("the table both cores read", () => {
  for (const [given, kept] of pairs.words) expect(descriptionWords(given), given).toBe(kept);
  for (const [text, holds] of pairs.addresses) expect(holdsAddress(text), text).toBe(holds);
});

const WORDS =
  "poster posters flower flowers red scarf man men car carved glass lens news old".split(" ");
/** The same numbers every time. */
function numbers(seed: number) {
  let n = seed;
  return (below: number) => {
    n = (n * 1103515245 + 12345) % 2147483648;
    return Math.floor((n / 2147483648) * below);
  };
}

test("a description only adds to what a search finds, and only after the rest", () => {
  const next = numbers(7);
  const some = (most: number) =>
    Array.from({ length: next(most + 1) }, () => WORDS[next(WORDS.length)]).join(" ");
  const items = Array.from({ length: 300 }, () => ({
    groups: [[some(2)], [some(2)], [some(3)]],
    description: next(2) ? some(8) : undefined,
  }));
  let added = 0;
  for (let i = 0; i < 400; i++) {
    const text = [some(2), WORDS[next(WORDS.length)]].join(" ");
    const query = queryWords(text) ?? [];
    let last = 0;
    let first = Number.POSITIVE_INFINITY;
    for (const { groups, description } of items) {
      const before = textMatches(query, groups.flat());
      const now = textMatches(query, groups.flat(), description);
      if (before) expect(now, text).toBe(true);
      if (!now) continue;
      const rank = matchRank(query, groups, description);
      if (before) expect(matchRank(query, groups), text).toBe(rank);
      const alone = query.every((q) => !textMatches([q], groups.flat()));
      if (alone) first = Math.min(first, rank);
      else last = Math.max(last, rank);
      if (alone) added++;
    }
    expect(last, text).toBeLessThan(first);
  }
  expect(added).toBeGreaterThan(100);
});

test("what a search finds in a description, in more languages than one", () => {
  expect(pairs.finds.length).toBeGreaterThan(20);
  for (const [words, search, isFound] of pairs.finds) {
    const query = queryWords(search);
    const found = !!query && textMatches(query, [], descriptionWords(words));
    expect(found, `${search} in ${words}`).toBe(isFound);
  }
});
