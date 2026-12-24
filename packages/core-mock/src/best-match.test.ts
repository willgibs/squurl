// The order best_match (API README, "Best match"): the places, the sum over several words, what a
// whole word is in other scripts, and its cursor.
import type { ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import type { GivenItem } from "./fixtures.ts";
import { createMockCore } from "./index.ts";

/** A core holding these items, the first added last; its answers are their titles' last words. */
function core(items: (Partial<GivenItem> & { title: string })[]) {
  const given: GivenItem[] = items.map((x, i) => ({
    width: 100,
    height: 100,
    age: i * 1000,
    ...x,
  }));
  const mock = createMockCore({ library: { collections: [], items: given } });
  const titles = new Map([...mock.library.tables.item.values()].map((r) => [r.id, r.title]));
  const api = createApi(mock);
  const name = (rows: unknown[][]) =>
    rows.map((r) =>
      titles
        .get(r[0] as ItemID)
        ?.split(" ")
        .at(-1),
    );
  const search = async (text: string, sort: "best_match" | "newest" = "best_match") =>
    name((await api.items.query({ filter: { text }, sort })).rows);
  return { api, name, search };
}

test("a whole word comes before the beginning of one, wherever they stand", async () => {
  const words = ["carved", "cards", "car"];
  for (const place of ["title", "tag", "address", "picture", "label"]) {
    const { search } = core(
      words.map((w) => ({
        title: place === "title" ? w : `it ${w.length}`,
        ...(place === "tag" ? { tags: [w] } : {}),
        ...(place === "address" ? { sourceUrl: `https://example.com/${w}` } : {}),
        ...(place === "picture" ? { text: w } : {}),
        ...(place === "label" ? { labels: [w] } : {}),
      })),
    );
    const by = (w: string) => (place === "title" ? w : String(w.length));
    expect(await search("car"), place).toEqual(["car", "carved", "cards"].map(by));
    expect(await search("car", "newest"), place).toEqual(words.map(by));
  }
});

test("a title, a note or a tag before an address or a maker, and those before what was read", async () => {
  const { search } = core([
    { title: "it read", text: "BUSINESS CARD" },
    { title: "it shows", labels: ["card"] },
    { title: "it address", sourceUrl: "https://example.com/card/1" },
    { title: "it maker", author: "Ada Cardew" },
    { title: "Letterpress cards" },
    { title: "it tagged", tags: ["card"] },
  ]);
  expect(await search("card")).toEqual(["tagged", "cards", "address", "maker", "read", "shows"]);
});

test("the words' places are added up, so one word that was only read does not level the rest", async () => {
  const { search } = core([
    { title: "it read", text: "riso poster" },
    { title: "poster half", text: "riso" },
    { title: "Riso posters" },
  ]);
  expect(await search("riso poster")).toEqual(["posters", "half", "read"]);
  expect(await search("poster riso")).toEqual(["posters", "half", "read"]);
});

test("case and accents are read as the search reads them; a character of a script without spaces is a word", async () => {
  const { search } = core([
    { title: "Cafés" },
    { title: "CAFÉ" },
    { title: "新東京" },
    { title: "東京都" },
    { title: "mid-centuryish" },
    { title: "mid-century" },
  ]);
  expect(await search("cafe")).toEqual(["CAFÉ", "Cafés"]);
  // Both hold the two characters whole, so the newer comes first.
  expect(await search("東京")).toEqual(["新東京", "東京都"]);
  expect(await search("mid-century")).toEqual(["mid-century", "mid-centuryish"]);
});

test("its pages follow on exactly, also where many items fit equally well", async () => {
  const { api, name, search } = core(
    Array.from({ length: 23 }, (_, i) => ({
      title: `${i % 3 === 0 ? "poster" : i % 3 === 1 ? "posters" : "it"} n${i}`,
      ...(i % 3 === 2 ? { text: "poster" } : {}),
    })),
  );
  const whole = await search("poster");
  const paged: unknown[][] = [];
  let cursor: string | null = null;
  do {
    const page = await api.items.query(
      cursor ? { cursor, limit: 4 } : { filter: { text: "poster" }, sort: "best_match", limit: 4 },
    );
    expect(page.total).toBe(23);
    paged.push(...page.rows);
    cursor = page.cursor;
  } while (cursor);
  expect(name(paged)).toEqual(whole);
  expect(new Set(whole).size).toBe(23);
});

test("beside a color the words order and the color only filters", async () => {
  const red = { palette: [{ color: 0xd02020, share: 1000 }] };
  const near = { palette: [{ color: 0xd42424, share: 1000 }] };
  const { api, name } = core([
    { title: "cards nearest", ...red },
    { title: "card near", ...near },
    { title: "card blue", palette: [{ color: 0x2020d0, share: 1000 }] },
  ]);
  const filter = { text: "card", color: 0xd02020 };
  expect(name((await api.items.query({ filter, sort: "best_match" })).rows)).toEqual([
    "near",
    "nearest",
  ]);
  expect(name((await api.items.query({ filter })).rows)).toEqual(["nearest", "near"]);
});
