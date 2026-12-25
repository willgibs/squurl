// The sample library's data, as its two products would read it.
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import type { GivenLibrary } from "../fixtures.ts";
import { createMockCore } from "../index.ts";
import samples from "./library.json";

const library = samples as GivenLibrary;

test("each board shows the pictures it names, and reading the library says nothing was done", async () => {
  const api = createApi(createMockCore({ library }));
  const { boards } = await api.boards.list({});
  const given = library.boards ?? [];
  expect(given.length).toBeGreaterThan(0);
  expect(boards.map((b) => b.name)).toEqual(given.map((b) => b.name));
  for (const [i, board] of given.entries()) {
    const { nodes, items } = await api.boards.get({ id: (boards[i] as (typeof boards)[0]).id });
    const pictures = board.blocks.flatMap((b) => b.pictures);
    expect(items, board.name).toHaveLength(pictures.length);
    expect(nodes.filter((n) => n.item)).toHaveLength(pictures.length);
  }
  expect((await api.history.list({})).activities).toEqual([]);
});

test("a picture's place has the picture's average, as in the app, in the rows as in its record", async () => {
  const api = createApi(createMockCore({ library }));
  const { rows } = await api.items.query({ filter: { scope: "library" }, limit: 200 });
  const { items } = await api.items.get({ ids: rows.map((row) => row[0]) });
  for (const [i, item] of items.entries()) {
    const color = library.items.find((given) => given.title === item.title)?.color;
    expect([rows[i]?.[3], item.color], item.title).toEqual([color, color]);
  }
});

test("More Like This answers by the measured distances, and those agree both ways round", async () => {
  const api = createApi(createMockCore({ library }));
  const { rows } = await api.items.query({ filter: { scope: "library" }, limit: 200 });
  const { items } = await api.items.get({ ids: rows.map((row) => row[0]) });
  const place = (id: string) => {
    const title = items.find((item) => item.id === id)?.title;
    return library.items.findIndex((item) => item.title === title);
  };
  for (const id of rows.slice(0, 3).map((row) => row[0])) {
    const near = await api.items.similar({ id, limit: 200 });
    expect(near.rows).toHaveLength(library.items.length - 1);
    const from = place(id);
    near.rows.forEach(([other], i) => {
      const [low, high] = [from, place(other)].sort((a, b) => a - b) as [number, number];
      expect(near.distances[i]).toBe(library.apart?.[high]?.[low]);
    });
  }
});
