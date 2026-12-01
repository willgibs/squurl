import type { ItemFilter, ItemID } from "@squurl/api/types";
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { mockPalette, paletteDistance } from "./analysis.ts";
import { createMockCore } from "./index.ts";

// Two 16 by 16 PNGs of conformance scenario 49: red stripes, and a blue and yellow check.
const STRIPES =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAGklEQVR42mO4o6EBR7+QAC5xhlENoxqGrwYALeENHxeDRN4AAAAASUVORK5CYII=";
const CHECK =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAJElEQVR42mOQszkBRx8uycERLnGGQaiBGEXI4oNRw2g8DAoNAMGTgRCtQlhfAAAAAElFTkSuQmCC";

test("the stand-in distance: 0 for the same palette, 2 from black to white, either way round", () => {
  const black = [{ color: 0x000000, share: 1000 }];
  const white = [{ color: 0xffffff, share: 1000 }];
  expect(paletteDistance(black, white)).toBe(2);
  expect(paletteDistance(white, black)).toBe(2);
  const blue = mockPalette(0x3a6ea5);
  const red = mockPalette(0xc8553d);
  expect(paletteDistance(blue, blue)).toBe(0);
  expect(paletteDistance(blue, red)).toBe(paletteDistance(red, blue));
  expect(paletteDistance(blue, red)).toBeGreaterThan(0);
});

test("nearest first, never the item itself, at most the limit, the same answer every time", async () => {
  const api = createApi(createMockCore({}));
  const id = (await api.items.query({ filter: { kinds: ["image"] }, limit: 1 })).rows[0]?.[0];
  const first = await api.items.similar({ id: id as ItemID });
  expect(first.state).toBe("ready");
  expect(first.rows.length).toBeGreaterThan(3);
  expect(first.rows.length).toBeLessThanOrEqual(50);
  expect(first.distances).toHaveLength(first.rows.length);
  expect(first.rows.map((row) => row[0])).not.toContain(id);
  for (const [i, distance] of first.distances.entries()) {
    expect(distance).toBeGreaterThanOrEqual(i === 0 ? 0 : (first.distances[i - 1] as number));
    expect(distance).toBeLessThanOrEqual(2);
  }
  expect(await api.items.similar({ id: id as ItemID })).toEqual(first);
  const three = await api.items.similar({ id: id as ItemID, limit: 3 });
  expect(three.rows).toEqual(first.rows.slice(0, 3));
});

test("pending: the item, or a picture the filter admits, is not read yet", async () => {
  const core = createMockCore({ items: 0, analysis: "manual" });
  const api = createApi(core);
  const add = async (base64: string) => {
    const added = await api.items.add({ inputs: [{ kind: "data", mime: "image/png", base64 }] });
    return (added.outcomes[0] as { id: ItemID }).id;
  };
  const stripes = await add(STRIPES);
  const nothing = { rows: [], distances: [] };
  expect(await api.items.similar({ id: stripes })).toEqual({ ...nothing, state: "pending" });
  core.library.finishAnalysis();
  expect(await api.items.similar({ id: stripes })).toEqual({ ...nothing, state: "ready" });

  const check = await add(CHECK);
  expect(await api.items.similar({ id: stripes })).toEqual({ ...nothing, state: "pending" });
  // A picture the filter leaves out cannot change the answer, so it does not make it pending.
  const gifs = await api.items.similar({ id: stripes, filter: { kinds: ["gif"] } });
  expect(gifs).toEqual({ ...nothing, state: "ready" });
  core.library.finishAnalysis();
  const done = await api.items.similar({ id: stripes });
  expect(done.state).toBe("ready");
  expect(done.rows.map((row) => row[0])).toEqual([check]);
});

test("the candidates are what items.query finds for the same filter, in every scope", async () => {
  const api = createApi(createMockCore({ items: 120 }));
  const query = async (filter: ItemFilter) =>
    (await api.items.query({ filter, limit: 200 })).rows.map((row) => row[0]);
  const pictures = await query({ kinds: ["image"] });
  const [a, b, c, d] = pictures as [ItemID, ItemID, ItemID, ItemID];
  // Every scope has pictures in it, and the starting items stand in each.
  await api.items.hide({ ids: [b, c] });
  await api.items.trash({ ids: [c, d] });
  const analyzed = async (ids: ItemID[]) =>
    ids.length === 0
      ? []
      : (await api.items.get({ ids })).items.filter((item) => item.palette).map((item) => item.id);
  for (const scope of [undefined, "library", "unsorted", "hidden", "trash", "all"] as const) {
    const filter: ItemFilter = scope ? { scope } : {};
    const queried = await query(filter);
    expect(queried.length, scope).toBeGreaterThan(0);
    for (const start of [a, b, c, d]) {
      const found = await api.items.similar({ id: start, filter, limit: 200 });
      const expected = await analyzed(queried.filter((id) => id !== start));
      expect(new Set(found.rows.map((row) => row[0])), `${scope} from ${start}`).toEqual(
        new Set(expected),
      );
      expect(found.state).toBe("ready");
    }
  }
});
