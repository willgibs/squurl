// The sample library's data, as its two products would read it.
import { takeRoom } from "@squurl/api/board-take";
import type { ItemID } from "@squurl/api/types";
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

test("the pictures on a board say what they are for, with room for their captions under them", async () => {
  const api = createApi(createMockCore({ library }));
  const { boards } = await api.boards.list({});
  const said = (library.boards ?? []).filter((b) => b.takes);
  expect(said.length).toBeGreaterThan(0);
  for (const { name, takes = {} } of said) {
    const board = boards.find((b) => b.name === name);
    const { nodes } = await api.boards.get({ id: (board as (typeof boards)[0]).id });
    const pictures = nodes.filter((n) => n.item);
    const ids = pictures.map((n) => n.item?.itemId as ItemID);
    const { items } = await api.items.get({ ids });
    const titles = new Map(library.items.map((item) => [item.title, item.file as string]));
    for (const n of pictures) {
      const file = titles.get(items.find((i) => i.id === n.item?.itemId)?.title ?? "") as string;
      expect(n.item?.take, file).toEqual(takes[file]);
      const foot = n.y + n.h + takeRoom(n.item?.take, n.w);
      const below = pictures.filter(
        (o) => o.y > n.y && o.x < n.x + n.w && o.x + o.w > n.x && o.y < foot,
      );
      expect(below, `under ${file}`).toEqual([]);
    }
  }
});

test("the screenshots are one run of the app they show, and each picture has a title of its own", async () => {
  const api = createApi(createMockCore({ library }));
  const { runs } = await api.items.runs({ filter: { scope: "unsorted" } });
  const shots = library.items.filter((item) => item.screenshotOf);
  expect(runs.map((run) => [run.app, run.rows.length])).toEqual([["Harbor", shots.length]]);
  expect(new Set(library.items.map((item) => item.title)).size).toBe(library.items.length);
});
