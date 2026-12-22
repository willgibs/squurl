// The sample library's boards, as its two products would read them.
import { createApi } from "@squurl/core-client";
import { expect, test } from "vitest";
import { createMockCore } from "../index.ts";
import { SAMPLE_BOARDS } from "./boards.ts";
import museum from "./library.json";

test("each board shows the pictures it names, and reading the library says nothing was done", async () => {
  const api = createApi(createMockCore({ library: { ...museum, boards: SAMPLE_BOARDS } }));
  const { boards } = await api.boards.list({});
  expect(boards.map((b) => b.name)).toEqual(["Birds and blossom", "Letterforms", "Poster wall"]);
  for (const [i, given] of SAMPLE_BOARDS.entries()) {
    const { nodes, items } = await api.boards.get({ id: (boards[i] as (typeof boards)[0]).id });
    const pictures = given.blocks.flatMap((b) => b.pictures);
    expect(items, given.name).toHaveLength(pictures.length);
    expect(nodes.filter((n) => n.item)).toHaveLength(pictures.length);
  }
  expect((await api.history.list({})).activities).toEqual([]);
});
