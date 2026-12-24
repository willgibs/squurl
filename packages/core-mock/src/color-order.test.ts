// The order by_color (API README, "By color"): the shared list, the rule's thresholds, its paging
// and what goes with it. Which pictures stand where was chosen by eye; these hold it.
import { readFileSync } from "node:fs";
import {
  COLOR_FAMILIES,
  colorPlace,
  NO_COLOR,
  oklab,
  read,
  shownColor,
} from "@squurl/api/color-order";
import type { ItemID, PaletteEntry } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { pngPalette } from "./analysis.ts";
import type { GivenItem } from "./fixtures.ts";
import { createMockCore } from "./index.ts";

const list = JSON.parse(
  readFileSync(new URL("../../api/conformance/color-order.json", import.meta.url), "utf8"),
) as { palettes: [[number, number][], number][] };

const palette = (...entries: [number, number][]): PaletteEntry[] =>
  entries.map(([color, share]) => ({ color, share }));
const FAMILIES = "pink red orange yellow green teal blue violet brown plain".split(" ");
const family = (...entries: [number, number][]) =>
  FAMILIES[Math.floor(colorPlace(palette(...entries)) / 1001)];

test("color-order.json: every palette's place, in every family", () => {
  expect(list.palettes.length).toBeGreaterThanOrEqual(100);
  const families = new Set(list.palettes.map(([, place]) => Math.floor(place / 1001)));
  expect(families.size).toBe(11);
  for (const [entries, place] of list.palettes) {
    for (const [color, share] of entries) {
      expect(Number.isInteger(color) && color >= 0 && color <= 0xffffff, `${color}`).toBe(true);
      expect(Number.isInteger(share) && share >= 1 && share <= 1000, `${share}`).toBe(true);
    }
    expect(colorPlace(palette(...entries)), JSON.stringify(entries)).toBe(place);
  }
});

test("a picture is of the color that stands out in it, not of the largest", () => {
  const [black, white, gray] = [0x141414, 0xf4f4f4, 0x606060];
  const [orange, red, yellow] = [0xd06a28, 0xd03020, 0xe0b020];
  expect(family([black, 936], [orange, 64])).toBe("orange");
  expect(family([black, 995], [orange, 5])).toBe("plain");
  expect(family([0xf2f0ea, 650], [yellow, 350])).toBe("yellow");
  // Under a tenth of a light picture is a touch of color; on a dark one it stands out.
  expect(family([white, 901], [red, 99])).toBe("plain");
  expect(family([white, 900], [red, 100])).toBe("red");
  expect(family([gray, 901], [red, 99])).toBe("red");
  // Paper and wood are no color; a strong one of the same hue is.
  expect(family([0xd8c3a0, 1000])).toBe("brown");
  expect(family([yellow, 1000])).toBe("yellow");
  // Hues on both sides of the start of the circle count together.
  expect(family([gray, 600], [0xe05080, 200], [0xe06030, 200])).toBe("pink");
});

test("a family runs from light to dark and the next one back; the quiet end goes to black", () => {
  const place = (color: number) => colorPlace(palette([color, 1000]));
  const inOrder = [
    [0xffc0cb, 0xe75480], // pinks fall
    [0x7a1010, 0xe03030], // reds rise
    [0xffb070, 0x8a4a10], // oranges fall
    [0x3a2a1a, 0xf0e6d0], // browns rise to creams
    [0xffffff, 0x808080, 0x000000], // whites fall to blacks
  ].map((colors) => colors.map(place));
  for (const places of inOrder) expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(inOrder.flat()).toEqual([...inOrder.flat()].sort((a, b) => a - b));
  expect(place(0x000000)).toBeLessThan(NO_COLOR);
  expect([colorPlace(undefined), colorPlace([])]).toEqual([NO_COLOR, NO_COLOR]);
  expect(read(0xffffff)).toMatchObject({ light: 1000, strong: 0, yellow: 0 });
});

test("equal places and items without a palette follow newest, and every page size gives one order", async () => {
  const given: GivenItem[] = [
    { title: "gray, new", palette: palette([0x808080, 1000]) },
    { title: "red", palette: palette([0xb3202a, 1000]) },
    { title: "gray, old", palette: palette([0x808080, 1000]) },
    { title: "blue", palette: palette([0x2348b0, 1000]) },
  ].map((x, i) => ({ width: 100, height: 100, age: i * 1000, ...x }));
  const mock = createMockCore({ library: { collections: [], items: given } });
  const api = createApi(mock);
  await api.items.add({
    inputs: [
      { kind: "url", url: "https://example.com", title: "link" },
      { kind: "note", text: "Words.", title: "note" },
    ],
  });
  const titles = new Map([...mock.library.tables.item.values()].map((r) => [r.id, r.title]));
  const want = ["red", "blue", "gray, new", "gray, old", "note", "link"];
  for (const limit of [1, 2, 3, 4, 5, 6, 100]) {
    const got: (string | undefined)[] = [];
    let page = await api.items.query({ sort: "by_color", limit });
    for (;;) {
      expect(page.total).toBe(6);
      got.push(...page.rows.map((r) => titles.get(r[0] as ItemID)));
      if (!page.cursor) break;
      page = await api.items.query({ cursor: page.cursor, limit });
    }
    expect(got, `pages of ${limit}`).toEqual(want);
  }
  const plain = await api.items.query({});
  expect(plain.rows.map((r) => titles.get(r[0] as ItemID))[0]).toBe("note");
});

test("a new PNG's palette chunk is the palette the mock reads", () => {
  const text = Buffer.from("tEXtSquurl palette\0BA6C73 900, 101010 100");
  const chunk = Buffer.alloc(text.length + 8);
  chunk.writeUInt32BE(text.length - 4, 0);
  text.copy(chunk, 4);
  const png = Buffer.concat([Buffer.alloc(8), chunk]);
  expect(pngPalette(png)).toEqual(palette([0xba6c73, 900], [0x101010, 100]));
  expect(pngPalette(Buffer.alloc(8))).toBeUndefined();
});

test("the color shown is of the family the picture stands in, and one of its own", () => {
  for (const [entries, place] of list.palettes) {
    const shown = shownColor(palette(...entries));
    if (entries.length === 0) {
      expect(shown).toBeNull();
      continue;
    }
    expect(shown?.family).toBe(COLOR_FAMILIES[Math.floor(place / 1001)]);
    if (shown?.family === "warm" || shown?.family === "plain") continue;
    expect(entries.map(([color]) => oklab(color))).toContainEqual(shown?.color);
  }
  // Mostly wood with a little salmon is a quiet picture, and is shown as one.
  const quiet = shownColor(palette([0xe8e2d6, 960], [0xf08070, 40]));
  expect(quiet?.family).toBe("warm");
  expect(Math.hypot(quiet?.color.a ?? 1, quiet?.color.b ?? 1)).toBeLessThan(0.05);
});
