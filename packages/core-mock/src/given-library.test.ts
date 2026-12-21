// MockOptions.library: a library given whole keeps its items' dates, collections and nesting,
// tags, palettes and texts; without it the seeded library is exactly what it was.
import { createApi, createCoreClient, inProcessTransport } from "@squurl/core-client";
import { expect, test } from "vitest";
import type { GivenLibrary } from "./fixtures.ts";
import { contentHash, textBytes } from "./ids.ts";
import { MockLibrary } from "./library.ts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 13, 9, 0, 0);

const LIBRARY: GivenLibrary = {
  collections: [{ name: "Pattern" }, { name: "Tilework", parent: "Pattern" }, { name: "Posters" }],
  items: [
    {
      title: "A tile",
      addedAt: NOW - 3 * DAY,
      width: 1400,
      height: 1000,
      sourceUrl: "https://museum.example/tile",
      sourceTitle: "A museum",
      author: "Unknown Tiler",
      collections: ["Tilework"],
      tags: ["tile", "blue"],
      palette: [
        { color: 0x1f3a8c, share: 700 },
        { color: 0xf4eee4, share: 300 },
      ],
    },
    {
      title: "A poster",
      addedAt: NOW - 40 * DAY,
      width: 900,
      height: 1400,
      collections: ["Posters"],
      tags: ["poster"],
      palette: [{ color: 0xd2401e, share: 1000 }],
      text: "MAY MILTON",
    },
    { title: "Unfiled", addedAt: NOW - DAY, width: 1000, height: 1000 },
  ],
};

/** Everything the seed writes, and what the analysis reports for each item. */
function fingerprint(lib: MockLibrary): string {
  const t = lib.tables;
  const state = {
    items: [...t.item.values()].map((row) => ({ ...row, ...lib.analysis.fields(row) })),
    collections: [...t.collection.values()],
    tags: [...t.tag.values()],
    memberships: [...t.collection_item.values()],
    itemTags: [...t.item_tag.values()],
  };
  return contentHash(textBytes(JSON.stringify(state)));
}

test("without the option the seeded library is unchanged", () => {
  // Recorded from the seed before the option existed, again when links took the real core's size
  // and the newest became files (lane MK1), and when links lost that size (lane LS1); any change
  // to the default seed fails here.
  expect(fingerprint(new MockLibrary())).toBe(DEFAULT_FINGERPRINT);
  expect(fingerprint(new MockLibrary({ seed: 3, items: 40 }))).toBe(SMALL_FINGERPRINT);
});

test("a given library keeps its dates, collections, nesting, tags, palettes and texts", async () => {
  const lib = new MockLibrary({ library: LIBRARY, items: 500 });
  const t = lib.tables;
  expect(t.item.size).toBe(3);
  const byTitle = new Map([...t.item.values()].map((row) => [row.title, row]));
  for (const item of LIBRARY.items) expect(byTitle.get(item.title)?.addedAt).toBe(item.addedAt);
  const tile = byTitle.get("A tile");
  expect(tile?.sourceUrl).toBe("https://museum.example/tile");
  expect(tile?.sourceTitle).toBe("A museum");
  expect(tile?.author).toBe("Unknown Tiler");

  const cols = new Map([...t.collection.values()].map((c) => [c.name, c]));
  expect([...cols.keys()]).toEqual(["Pattern", "Tilework", "Posters"]);
  expect(cols.get("Tilework")?.parentId).toBe(cols.get("Pattern")?.id);
  expect(cols.get("Pattern")?.parentId).toBeUndefined();

  const api = createApi(createCoreClient(inProcessTransport(lib.connect())));
  const ids = async (filter: object) =>
    (await api.items.query({ filter, limit: 10 } as never)).rows.map(
      (r) => t.item.get(r[0] as string)?.title,
    );
  expect(await ids({ collectionIds: [cols.get("Tilework")?.id] })).toEqual(["A tile"]);
  expect(await ids({ scope: "unsorted" })).toEqual(["Unfiled"]);
  const tagNames = [...t.tag.values()].map((tag) => tag.name).sort();
  expect(tagNames).toEqual(["blue", "poster", "tile"]);

  expect(tile && lib.analysis.fields(tile).palette).toEqual(LIBRARY.items[0]?.palette);
  const poster = byTitle.get("A poster");
  expect(poster && lib.analysis.fields(poster)).toMatchObject({
    analysis: "done",
    palette: [{ color: 0xd2401e, share: 1000 }],
    imageTextLength: "MAY MILTON".length,
  });
  expect(await ids({ text: "milton" })).toEqual(["A poster"]);
  expect(await ids({ text: "tiler" })).toEqual(["A tile"]);
});

const DEFAULT_FINGERPRINT = "af3d2772ec7a8f74";
const SMALL_FINGERPRINT = "ee1d369ab69949b8";
