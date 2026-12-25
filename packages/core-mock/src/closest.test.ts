// What comes closest to a search that finds nothing (API README, "What comes closest"): the table both
// cores read, and what `items.query` does around it.
import { readFileSync } from "node:fs";
import { CLOSEST_ENOUGH, CLOSEST_MAX } from "@squurl/api/limits";
import { queryWords, textMatches } from "@squurl/api/text-search";
import type { ClosestAnswer, ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { closest } from "./closest.ts";
import type { GivenItem } from "./fixtures.ts";
import { createMockCore } from "./index.ts";

interface Pairs {
  items: {
    title: string;
    note?: string;
    tags?: string[];
    author?: string;
    sourceUrl?: string;
    text?: string;
    labels?: string[];
    details?: string[];
    palette?: [color: number, share: number][];
  }[];
  searches: { text: string; closest?: ClosestAnswer; finds: string[] }[];
}

const pairs = JSON.parse(
  readFileSync(new URL("../../api/conformance/closest-pairs.json", import.meta.url), "utf8"),
) as Pairs;

test("the table both cores read", () => {
  const items = pairs.items.map((item, i) => ({
    id: String(100 - i),
    addedAt: -i,
    title: item.title,
    groups: [
      [item.title, item.note, ...(item.tags ?? [])],
      [item.author, item.sourceUrl, ...(item.details ?? [])],
      [item.text, ...(item.labels ?? [])],
    ],
    palette: item.palette?.map(([color, share]) => ({ color, share })),
  }));
  for (const { text, closest: says, finds } of pairs.searches) {
    const words = queryWords(text);
    const matches = items.filter((i) => words && textMatches(words, i.groups.flat()));
    const near = matches.length > 0 ? null : closest(text, items);
    expect(near?.says, text).toEqual(says);
    expect(near?.rows.map((r) => r.item.title) ?? matches.map((i) => i.title), text).toEqual(finds);
  }
});

const GRAY = [{ color: 0x7d7f7a, share: 1000 }];

function core(items: Partial<GivenItem>[]) {
  const given = items.map((x, i) => ({
    ...{ title: `it ${i}`, width: 100, height: 100, age: i * 1000, palette: GRAY },
    ...x,
  }));
  const mock = createMockCore({ library: { collections: [], items: given } });
  const titles = new Map([...mock.library.tables.item.values()].map((r) => [r.id, r.title]));
  return { api: createApi(mock), name: (row: unknown[]) => titles.get(row[0] as ItemID) };
}

test("what comes closest ends at the most, what has every word does not, and pages hold it all", async () => {
  const many = CLOSEST_MAX + 20;
  const { api } = core([
    ...Array.from({ length: many }, () => ({ tags: ["lamp"] })),
    ...Array.from({ length: many }, () => ({
      palette: [{ color: 0x43a047, share: 1000 }],
    })),
  ]);
  const pagesOf = async (text: string) => {
    const ids: string[] = [];
    let page = await api.items.query({ filter: { text }, closest: true, limit: 7 });
    const { closest: says, total } = page;
    for (;;) {
      expect(page.closest).toEqual(says);
      expect(page.total).toBe(total);
      ids.push(...page.rows.map((row) => row[0]));
      if (!page.cursor) break;
      page = await api.items.query({ cursor: page.cursor, limit: 7 });
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(total);
    const whole = await api.items.query({ filter: { text }, closest: true });
    expect(whole.rows.map((row) => row[0])).toEqual(ids);
    return { total, says };
  };
  expect(await pagesOf("green lamp")).toEqual({
    total: CLOSEST_MAX,
    says: { words: 2, most: 1, missing: [], colors: [] },
  });
  expect(await pagesOf("green")).toEqual({
    total: many,
    says: { words: 1, most: 1, missing: [], colors: ["green"] },
  });
});

test("items with fewer than half of the words fill up what would be a short page", async () => {
  const one = { tags: ["oak"] };
  const two = { tags: ["oak", "lamp"] };
  const search = async (twos: number) => {
    const { api } = core([...Array(twos).fill(two), one, one]);
    const text = "oak lamp portrait";
    return (await api.items.query({ filter: { text }, closest: true })).total;
  };
  expect(await search(CLOSEST_ENOUGH - 1)).toBe(CLOSEST_ENOUGH + 1);
  expect(await search(CLOSEST_ENOUGH)).toBe(CLOSEST_ENOUGH);
});

test("a condition is not loosened, and only its items decide what is missing", async () => {
  const { api, name } = core([
    { title: "Lamp", palette: [{ color: 0x43a047, share: 1000 }] },
    { title: "Chair" },
  ]);
  const res = await api.items.query({
    filter: { text: "lamp chair", color: 0x43a047 },
    closest: true,
  });
  expect(res.rows.map(name)).toEqual(["Lamp"]);
  expect(res.closest).toEqual({ words: 2, most: 1, missing: ["chair"], colors: [] });
});
