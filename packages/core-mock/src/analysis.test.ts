import type { Event, ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { cutText, mockPalette } from "./analysis.ts";
import { createMockCore } from "./index.ts";

// The 4 by 2 PNG of conformance scenario 25, with no text of its own.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAACCAIAAADwyuo0AAAAEElEQVR4nGM4YaMBRwzIHAB++glhzkZgJwAAAABJRU5ErkJggg==";

test("the palette rule: 3 to 5 entries, the item's colour first, shares adding up to 1000", () => {
  for (const color of [0, 1, 2, 0xffffff, 0x3a6ea5, 0xc8553d]) {
    const palette = mockPalette(color);
    expect(palette.length).toBeLessThanOrEqual(3 + (color % 3));
    expect(palette[0]?.color).toBe(color);
    expect(new Set(palette.map((e) => e.color)).size).toBe(palette.length);
    expect(palette.reduce((n, e) => n + e.share, 0)).toBe(1000);
    for (const [i, e] of palette.entries()) {
      expect(e.color).toBeGreaterThanOrEqual(0);
      expect(e.color).toBeLessThanOrEqual(0xffffff);
      if (i > 0) expect(e.share).toBeLessThanOrEqual(palette[i - 1]?.share ?? 0);
    }
  }
});

test("a palette never holds the same colour twice: pure black and white merge their shades", () => {
  expect(mockPalette(0x000000)).toEqual([
    { color: 0x000000, share: 850 },
    { color: 0x808080, share: 150 },
  ]);
  expect(mockPalette(0xffffff)).toEqual([
    { color: 0xffffff, share: 710 },
    { color: 0x8c8c8c, share: 290 },
  ]);
});

test("the cut keeps whole lines, or 20,000 code points of a first line that is longer", () => {
  expect(cutText("a\nb")).toEqual({ text: "a\nb", truncated: false });
  const line = "x".repeat(9_999);
  expect(cutText(`${line}\n${line}\n${line}`)).toEqual({
    text: `${line}\n${line}`,
    truncated: true,
  });
  // Exactly 20,000 code points of whole lines before a line break: all of it.
  const exact = `${"y".repeat(9_999)}\n${"y".repeat(10_000)}`;
  expect(cutText(`${exact}\nz`)).toEqual({ text: exact, truncated: true });
  // One long line: cut at 20,000 code points, never inside a surrogate pair.
  const long = cutText("😀".repeat(20_001));
  expect(long.truncated).toBe(true);
  expect(Array.from(long.text)).toHaveLength(20_000);
});

test("the sample library is read already, and a few sample images carry invented text", async () => {
  const api = createApi(createMockCore({}));
  const info = await api.library.info();
  expect(info.analysisPendingCount).toBe(0);
  const found = await api.items.query({ filter: { text: "marche soir", scope: "all" } });
  expect(found.total).toBe(1);
  const id = found.rows[0]?.[0] as ItemID;
  const [item] = (await api.items.get({ ids: [id] })).items;
  expect(item?.analysis).toBe("done");
  expect(item?.palette?.length).toBeGreaterThanOrEqual(3);
  const text = await api.items.imageText({ ids: [id] });
  expect(text.texts[0]?.languages).toEqual(["fr"]);
  expect(text.texts[0]?.text.startsWith("Marché du soir\n")).toBe(true);
  // Notes are never analysed.
  const notes = await api.items.query({ filter: { kinds: ["note"], scope: "all" } });
  const [note] = (await api.items.get({ ids: [notes.rows[0]?.[0] as ItemID] })).items;
  expect(note?.analysis).toBeUndefined();
  expect(note?.palette).toBeUndefined();
});

test("a new picture is pending until the tick, which a test drives; rev and updatedAt stay", async () => {
  const core = createMockCore({ items: 0, analysis: "manual" });
  const api = createApi(core);
  const events: Event[] = [];
  core.library.connect().subscribe((e) => events.push(e));
  const added = await api.items.add({ inputs: [{ kind: "data", mime: "image/png", base64: PNG }] });
  const id = (added.outcomes[0] as { id: ItemID }).id;
  const [before] = (await api.items.get({ ids: [id] })).items;
  expect(before?.analysis).toBe("pending");
  expect(before?.palette).toBeUndefined();
  expect(before?.imageTextLength).toBeUndefined();
  expect((await api.library.info()).analysisPendingCount).toBe(1);
  expect(await api.items.imageText({ ids: [id] })).toEqual({
    texts: [],
    pending: [id],
    none: [],
    missing: [],
  });

  expect(core.library.finishAnalysis()).toEqual([id]);
  await Promise.resolve(); // events are delivered in a microtask
  const ready = events.filter((e) => e.event === "analysis.ready");
  expect(ready).toMatchObject([{ itemIds: [id], truncated: false }]);
  const [after] = (await api.items.get({ ids: [id] })).items;
  expect(after).toMatchObject({ analysis: "done", imageTextLength: 0 });
  expect(after?.rev).toBe(before?.rev);
  expect(after?.updatedAt).toBe(before?.updatedAt);
  expect((await api.library.info()).analysisPendingCount).toBe(0);
  expect((await api.items.imageText({ ids: [id] })).none).toEqual([id]);
  expect(core.library.finishAnalysis()).toEqual([]);
});
