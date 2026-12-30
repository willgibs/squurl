import type { CollectionID, Item, TagID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { Catalog } from "@squurl/data";
import { describe, expect, it } from "vitest";
import { readWords } from "./read.ts";
import { aspectOf, inRoom, inRows, standsLarge, toward } from "./rows.ts";
import { PanelSearch } from "./search.ts";

const catalog: Catalog = {
  tags: [
    { id: "tag_1" as TagID, name: "packaging" },
    { id: "tag_2" as TagID, name: "hand lettering" },
  ],
  collections: [{ id: "col_1" as CollectionID, name: "Kiln and Co" }],
  kinds: [{ id: "video", name: "Videos" }],
};

describe("what typed words ask for", () => {
  const read = (text: string) => {
    const { words, conditions, color } = readWords(text, catalog);
    return { words, conditions, color };
  };
  it("leaves plain words alone", () => {
    expect(read("  poster   type ")).toEqual({ words: "poster type", conditions: [], color: null });
  });
  it("finds a color among plain words, and what is left without it", () => {
    expect(read("green packaging").color).toEqual({
      color: 0x43a047,
      word: "green",
      name: "Green",
      words: "packaging",
    });
    expect(read("#2f7d4f").color).toEqual({
      color: 0x2f7d4f,
      word: "2F7D4F",
      name: "2F7D4F",
      words: "",
    });
    // Six letters that are also hex digits are a word.
    expect(read("facade").color).toBeNull();
    expect(read("greenhouse").color).toBeNull();
  });
  it("reads the typed forms wherever they stand, and the words around them", () => {
    const both = read("box tag:hand lettering poster color:teal wide");
    expect(both.words).toBe("box poster wide");
    expect(both.conditions).toEqual([
      { type: "tag", id: "tag_2" },
      { type: "color", color: 0x128c84, word: "teal" },
    ]);
    // A color was asked for: no second one is taken from the words.
    expect(read("red color:teal").color).toBeNull();
    expect(read("untagged kind:vid").conditions).toHaveLength(2);
  });
  it("finds a name before it is written out, and leaves what names nothing as words", () => {
    expect(read("in:kiln").conditions).toEqual([{ type: "collection", id: "col_1" }]);
    expect(read("tag:zebra")).toMatchObject({ words: "tag:zebra", conditions: [] });
    expect(read("retag:packaging")).toMatchObject({ words: "retag:packaging", conditions: [] });
    // Still being written: searched as nothing yet.
    expect(read("box color:")).toMatchObject({ words: "box", conditions: [] });
  });
});

describe("even rows", () => {
  const rule = { width: 696, rowHeight: 144, gap: 8 };
  const many = Array.from({ length: 40 }, (_, i) => aspectOf(300 + ((i * 97) % 500), 400));
  it("ends every row at the edge, and never overlaps", () => {
    const { tiles } = inRows(many, rule);
    expect(tiles.map((t) => t.index)).toEqual(many.map((_, i) => i));
    for (const [i, t] of tiles.entries()) {
      const next = tiles[i + 1];
      if (next?.row === t.row) expect(next.x).toBe(t.x + t.w + 8);
      else if (next) expect(t.x + t.w).toBe(696);
    }
  });
  it("shows few pictures large, one no taller than the most", () => {
    expect(inRoom([1], rule, 324, 124, 216).tiles[0]).toMatchObject({ h: 216, w: 216 });
    const nine = inRoom(many.slice(0, 9), rule, 324, 124, 216);
    expect(nine.height).toBeLessThanOrEqual(324);
    expect(inRoom(many, rule, 324, 124, 216).height).toBeGreaterThan(324);
  });
  it("keeps a row a row with a very wide and a very tall picture", () => {
    expect(aspectOf(10_000, 100)).toBe(2.4);
    expect(aspectOf(100, 10_000)).toBe(0.56);
    expect(aspectOf(0, 0)).toBeCloseTo(4 / 3);
    expect(inRows([], rule)).toEqual({ tiles: [], height: 0 });
  });
  it("goes where the eye does", () => {
    const { tiles } = inRows(many, rule);
    const below = toward(tiles, 1, "down");
    expect(tiles[below]?.row).toBe(1);
    expect(toward(tiles, below, "up")).toBe(1);
    expect([toward(tiles, 0, "left"), toward(tiles, 0, "up")]).toEqual([0, 0]);
    expect(toward(tiles, 39, "right")).toBe(39);
  });
});

describe("a note looked at", () => {
  it("stands large while it fits without a scroll", () => {
    expect(standsLarge(undefined, "Try the brick red.")).toBe(true);
    expect(standsLarge("Glaze", Array(7).fill("one line").join("\n"))).toBe(true);
    expect(standsLarge("Glaze", Array(8).fill("one line").join("\n"))).toBe(false);
    expect(standsLarge(undefined, "word ".repeat(70))).toBe(true);
    expect(standsLarge(undefined, "word ".repeat(80))).toBe(false);
  });
});

describe("the search", () => {
  const item = (id: string, more: Partial<Item> = {}) =>
    ({ id, kind: "image", width: 4, height: 3, ...more }) as Item;
  const all = new Map(
    [
      item("itm_a"),
      item("itm_b"),
      item("itm_c"),
      item("itm_hidden", { hiddenAt: "2026-12-01T00:00:00Z" as Item["hiddenAt"] }),
      item("itm_trashed", { trashedAt: "2026-12-01T00:00:00Z" as Item["trashedAt"] }),
    ].map((i) => [i.id, i]),
  );
  function searching(answer: (filter: { text?: string; color?: number }) => string[]) {
    const asked: { filter: object; sort?: string }[] = [];
    const client = {
      call: async (command: string, params: never) => {
        if (command === "items.get") {
          const { ids } = params as { ids: string[] };
          return { items: ids.flatMap((id) => all.get(id as Item["id"]) ?? []), missing: [] };
        }
        asked.push(params);
        const ids = answer((params as { filter: { text?: string } }).filter);
        return { rows: ids.map((id) => [id]), total: ids.length, cursor: null };
      },
    } as unknown as CoreClient;
    const search = new PanelSearch({
      client,
      catalog: () => catalog,
      opened: async () => ["itm_hidden", "itm_a", "brd_1", "itm_trashed", "itm_c"],
      debounceMs: 0,
    });
    const next = () => new Promise<void>((r) => search.subscribe(r));
    return { search, asked, next };
  }

  it("opens with what was saved and opened last, never the hidden or the trashed", async () => {
    const { search } = searching(() => ["itm_a", "itm_b"]);
    await search.start();
    const { items, opened } = search.getSnapshot();
    expect(items.map((i) => i.id)).toEqual(["itm_a", "itm_b"]);
    expect(opened.map((i) => i.id)).toEqual(["itm_c"]);
  });
  it("puts what the words find before the pictures of a color they name", async () => {
    const { search, asked, next } = searching((f) =>
      f.color === undefined ? ["itm_c"] : ["itm_a", "itm_c"],
    );
    search.setText("green box");
    await next();
    expect(search.getSnapshot().items.map((i) => i.id)).toEqual(["itm_c", "itm_a"]);
    expect(search.getSnapshot().total).toBeNull();
    expect(asked).toMatchObject([
      { filter: { text: "green box" }, sort: "best_match" },
      { filter: { text: "box", color: 0x43a047 }, sort: "nearest_color" },
    ]);
    // Never another scope than the library, which is the core's own when none is said.
    expect(JSON.stringify(asked)).not.toContain("scope");
  });
  it("never lets an older answer replace a newer one", async () => {
    let release = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const { search, next } = searching((f) => (f.text === "old" ? ["itm_a"] : ["itm_b"]));
    const call = (search as unknown as { o: { client: CoreClient } }).o.client;
    const real = call.call as (c: string, p: unknown) => Promise<unknown>;
    call.call = (async (c: string, p: { filter?: { text?: string } }) => {
      if (p.filter?.text === "old") await held;
      return real(c, p);
    }) as never;
    search.setText("old");
    await new Promise((r) => setTimeout(r, 5));
    search.setText("new");
    await next();
    release();
    await new Promise((r) => setTimeout(r, 5));
    expect(search.getSnapshot()).toMatchObject({ text: "new", items: [{ id: "itm_b" }] });
  });
});
