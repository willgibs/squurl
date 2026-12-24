// Pictures of a color (contract 0.22.0): the distance, the shared list, the condition, the order
// nearest_color and its paging, and library.colors, on palettes chosen through MockOptions.library.
import { readFileSync } from "node:fs";
import { oklab } from "@squurl/api/color-order";
import type { ItemID, PaletteEntry } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import {
  ciede2000,
  colorBin,
  colorDistance,
  libraryColors,
  named,
  rgbFromOklab,
  sameName,
} from "./color.ts";
import type { GivenItem } from "./fixtures.ts";
import { createMockCore } from "./index.ts";

const list = JSON.parse(
  readFileSync(new URL("../../api/conformance/color-pairs.json", import.meta.url), "utf8"),
) as {
  pairs: [number, number, number][];
  bins: [number, number][];
  names: [number, number | null, number][];
  vivid: [number, number, number | null][];
};

/** A core holding these pictures, each named by its title, the first added last. */
function core(items: { title: string; palette: PaletteEntry[]; age?: number }[]) {
  const given: GivenItem[] = items.map((x, i) => ({
    width: 100,
    height: 100,
    age: i * 1000,
    ...x,
  }));
  const mock = createMockCore({ library: { collections: [], items: given } });
  const titles = new Map([...mock.library.tables.item.values()].map((r) => [r.id, r.title]));
  return {
    api: createApi(mock),
    mock,
    title: (rows: unknown[][]) => rows.map((r) => titles.get(r[0] as ItemID)),
  };
}

test("CIEDE2000 gives Sharma, Wu and Dalal's published distances to four decimals", () => {
  // Their table 1, pairs 1, 7, 10, 11, 13, 15, 17, 19, 25, 27 and 34 (10 to 15 straddle the hue
  // discontinuities), as the spike's selftest holds them.
  const pairs: [number[], number[], number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.001], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
    [[50, -0.001, 2.49], [50, 0.0009, -2.49], 4.8045],
    [[50, -0.001, 2.49], [50, 0.0011, -2.49], 4.7461],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[50, 2.5, 0], [56, -27, -3], 31.903],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
    [[61.2901, 3.7196, -5.3901], [61.4292, 2.248, -4.962], 1.8731],
    [[90.8027, -2.0831, 1.441], [91.1528, -1.6435, 0.0447], 1.4441],
  ];
  const lab = ([l, a, b]: number[]) => ({ l: l as number, a: a as number, b: b as number });
  for (const [p, q, want] of pairs) {
    expect(Number(ciede2000(lab(p), lab(q)).toFixed(4))).toBe(want);
    expect(Number(ciede2000(lab(q), lab(p)).toFixed(4))).toBe(want);
  }
});

test("color-pairs.json: every pair's rounded distance and every color's bin", () => {
  expect(list.pairs.length).toBeGreaterThanOrEqual(40);
  expect(new Set(list.bins.map(([, bin]) => bin)).size).toBeGreaterThanOrEqual(30);
  for (const [picked, entry, distance] of list.pairs) {
    expect(colorDistance(picked, entry), `${picked} ${entry}`).toBe(distance);
  }
  for (const [color, bin] of list.bins) expect(colorBin(color), `${color}`).toBe(bin);
  // OKLab there and back keeps a color.
  for (const [color] of list.bins) expect(rgbFromOklab(oklab(color))).toBe(color);
});

test("color-pairs.json: every color's name, and the distance of a vivid color by its name", () => {
  expect(new Set(list.names.map(([, name]) => name)).size).toBe(9);
  for (const [color, name, vivid] of list.names) {
    expect([named(color).name, named(color).vivid], `${color}`).toEqual([name, vivid]);
  }
  expect(list.vivid.length).toBeGreaterThanOrEqual(100);
  for (const [picked, entry, distance] of list.vivid) {
    const got = sameName(picked, entry) ? colorDistance(picked, entry, 2) : null;
    expect(got, `${picked} ${entry}`).toBe(distance);
  }
});

test("a picture is found by its one vivid color too, however small, after those full of the color", async () => {
  const [orange, handle] = [0xf28c28, 0xcc501b];
  const black = { color: 0x0d0d0f, share: 997 };
  const { api, title } = core([
    { title: "radio", palette: [black, { color: handle, share: 3 }] },
    // Its shade is right and its name is not: red to anybody.
    { title: "ruby", palette: [black, { color: 0xba3129, share: 3 }] },
    // Orange, and something more vivid.
    {
      title: "blue with a little orange",
      palette: [
        { color: 0x2a54e5, share: 960 },
        { color: orange, share: 40 },
      ],
    },
    { title: "gray", palette: [{ color: 0x8a8a8a, share: 1000 }] },
    { title: "amber", palette: [{ color: 0xf5a623, share: 60 }, black] },
    {
      title: "a little orange",
      palette: [
        { color: 0x101010, share: 951 },
        { color: orange, share: 49 },
      ],
    },
  ]);
  const found = await api.items.query({ filter: { color: orange } });
  expect(title(found.rows)).toEqual(["amber", "a little orange", "radio"]);
  const first = await api.items.query({ filter: { color: orange }, limit: 2 });
  const next = await api.items.query({ cursor: first.cursor as string });
  expect(title([...first.rows, ...next.rows])).toEqual(["amber", "a little orange", "radio"]);
  expect(title((await api.items.query({ filter: { color: 0xd32f2f } })).rows)).toEqual(["ruby"]);
  // A color too weak to have a name finds only what is close to it.
  expect((await api.items.query({ filter: { color: 0x87573a } })).total).toBe(0);
  const { colors } = await api.library.colors({ filter: { color: handle } });
  expect(colors.some((c) => c.items === 1 && colorBin(c.color) === colorBin(handle))).toBe(true);
});

test("the condition: no palette never matches; a share of 49 does not count, 50 does; 14.4 matches, 14.5 does not", async () => {
  // Gray enough to have no name, so its share alone decides.
  const blue = 0x5f6f80;
  const [picked, at144, at145] = [12217459, 10453106, 12879983];
  expect([colorDistance(picked, at144), colorDistance(picked, at145)]).toEqual([14.4, 14.5]);
  const { api, title } = core([
    {
      title: "49",
      palette: [
        { color: 0x101010, share: 951 },
        { color: blue, share: 49 },
      ],
    },
    {
      title: "50",
      palette: [
        { color: 0x101010, share: 950 },
        { color: blue, share: 50 },
      ],
    },
    { title: "14.4", palette: [{ color: at144, share: 1000 }] },
    { title: "14.5", palette: [{ color: at145, share: 1000 }] },
  ]);
  await api.items.add({ inputs: [{ kind: "note", text: "No picture." }] });
  expect(title((await api.items.query({ filter: { color: blue } })).rows)).toEqual(["50"]);
  expect(title((await api.items.query({ filter: { color: picked } })).rows)).toEqual(["14.4"]);
  expect((await api.items.query({ filter: { color: 0x000000, kinds: ["note"] } })).total).toBe(0);
});

test("the nearest entry counts and its share orders; then newest's order", async () => {
  const c = 12217459;
  const near = 10453106; // 14.4 away
  const { api, title } = core([
    {
      title: "far, large",
      palette: [
        { color: near, share: 900 },
        { color: 0x000000, share: 100 },
      ],
    },
    {
      title: "exact, small",
      palette: [
        { color: near, share: 700 },
        { color: c, share: 300 },
      ],
    },
    {
      title: "exact, large",
      palette: [
        { color: c, share: 600 },
        { color: near, share: 400 },
      ],
    },
    {
      title: "exact, small, older",
      palette: [
        { color: c, share: 300 },
        { color: 0xffffff, share: 700 },
      ],
    },
  ]);
  const order = ["exact, large", "exact, small", "exact, small, older", "far, large"];
  expect(title((await api.items.query({ filter: { color: c } })).rows)).toEqual(order);
  expect(
    title((await api.items.query({ filter: { color: c }, sort: "nearest_color" })).rows),
  ).toEqual(order);
  // Any other order keeps its own; the color only filters.
  expect(title((await api.items.query({ filter: { color: c }, sort: "newest" })).rows)).toEqual([
    "far, large",
    "exact, small",
    "exact, large",
    "exact, small, older",
  ]);
});

test("nearest_color without a color is an invalid parameter", async () => {
  const { api } = core([]);
  await expect(api.items.query({ sort: "nearest_color" })).rejects.toMatchObject({
    error: {
      code: "INVALID",
      message: "items.query: invalid request",
      issues: [{ path: "$.params.sort", message: "nearest_color needs filter.color" }],
    },
  });
});

test("paging through nearest_color over three pages is exact across ties", async () => {
  const c = 0xc8553d;
  const items = Array.from({ length: 8 }, (_, i) => ({
    title: `t${i}`,
    // Equal distances and shares, and pairs of equal added times, so the ids break ties.
    palette: [
      { color: c, share: i < 6 ? 500 : 400 },
      { color: 0x222222, share: i < 6 ? 500 : 600 },
    ],
    age: Math.floor(i / 2) * 1000,
  }));
  const { api, mock, title } = core(items);
  const rows = (await api.items.query({ filter: { color: c } })).rows;
  const whole = rows.map((r) => r[0]);
  // Equal distance, share and added time: the larger id first, as newest breaks ties.
  const id = new Map([...mock.library.tables.item.values()].map((r) => [r.title, r.id]));
  const pair = (x: string, y: string) =>
    (id.get(x) as string) > (id.get(y) as string) ? [x, y] : [y, x];
  expect(title(rows)).toEqual(
    [pair("t0", "t1"), pair("t2", "t3"), pair("t4", "t5"), pair("t6", "t7")].flat(),
  );
  const paged: unknown[] = [];
  let page = await api.items.query({ filter: { color: c }, limit: 3 });
  let pages = 1;
  paged.push(...page.rows.map((r) => r[0]));
  while (page.cursor) {
    page = await api.items.query({ cursor: page.cursor, limit: 3 });
    paged.push(...page.rows.map((r) => r[0]));
    pages++;
  }
  expect(pages).toBe(3);
  expect(paged).toEqual(whole);
});

test("items.similar's filter takes the color and only narrows what is compared", async () => {
  const c = 0x2a9d8f;
  const { api, mock, title } = core([
    { title: "start", palette: [{ color: 0x111111, share: 1000 }] },
    { title: "teal", palette: [{ color: c, share: 1000 }] },
    {
      title: "teal too",
      palette: [
        { color: c, share: 600 },
        { color: 0x111111, share: 400 },
      ],
    },
    { title: "black", palette: [{ color: 0x111111, share: 1000 }] },
  ]);
  const start = [...mock.library.tables.item.values()].find((r) => r.title === "start")
    ?.id as ItemID;
  const all = await api.items.similar({ id: start });
  expect(title(all.rows)).toEqual(["black", "teal too", "teal"]);
  const teal = await api.items.similar({ id: start, filter: { color: c } });
  expect(title(teal.rows)).toEqual(["teal too", "teal"]);
});

test("library.colors leaves out hidden and trashed pictures, has fewer than 12 bins or none", async () => {
  const { api, mock } = core([
    { title: "red", palette: [{ color: 0xc8553d, share: 1000 }] },
    {
      title: "red too",
      palette: [
        { color: 0xc8553d, share: 800 },
        { color: 0x1f3a8c, share: 200 },
      ],
    },
    { title: "blue", palette: [{ color: 0x1f3a8c, share: 1000 }] },
  ]);
  const id = (t: string) =>
    [...mock.library.tables.item.values()].find((r) => r.title === t)?.id as ItemID;
  const red = { color: 0xc8553d, items: 2 };
  expect((await api.library.colors({})).colors).toEqual([red, { color: 0x1f3a8c, items: 2 }]);
  await api.items.hide({ ids: [id("blue")] });
  expect((await api.library.colors({})).colors).toEqual([red, { color: 0x1f3a8c, items: 1 }]);
  await api.items.trash({ ids: [id("red too")] });
  expect((await api.library.colors({})).colors).toEqual([{ color: 0xc8553d, items: 1 }]);
  await api.items.trash({ ids: [id("red")] });
  expect((await api.library.colors({})).colors).toEqual([]);
  expect((await createApi(createMockCore({ items: 0 })).library.colors({})).colors).toEqual([]);
});

test("library.colors: the heaviest first, ties in bin order, at most 12, only bins a main color is in", () => {
  // One color in each of 14 chromatic bins (from the shared list), weights 100 to 1400 except
  // two equal ones; a 15th bin holds only small entries and is left out.
  const chromatic = list.bins.filter(([, bin]) => bin >= 5).slice(0, 15);
  const palettes = chromatic.map(([color], i) =>
    i === 14 ? [{ color, share: 49 }] : [{ color, share: i === 3 ? 300 : (i + 1) * 100 }],
  );
  const answer = libraryColors([...palettes, ...palettes.slice(0, 1)]);
  expect(answer).toHaveLength(12);
  const weights = (i: number) => (i === 3 ? 300 : (i + 1) * 100) * (i === 0 ? 2 : 1);
  const expected = chromatic
    .slice(0, 14)
    .map(([color, bin], i) => ({ color, bin, weight: weights(i), items: i === 0 ? 2 : 1 }))
    .sort((x, y) => y.weight - x.weight || x.bin - y.bin)
    .slice(0, 12)
    .map(({ color, items }) => ({ color, items }));
  expect(answer).toEqual(expected);
});

test("library.colors on the seeded library: at most 12, each counting a picture or more", async () => {
  const { colors } = await createApi(createMockCore({})).library.colors({});
  expect(colors.length).toBeGreaterThan(0);
  expect(colors.length).toBeLessThanOrEqual(12);
  for (const c of colors) expect(c.items).toBeGreaterThanOrEqual(1);
});
