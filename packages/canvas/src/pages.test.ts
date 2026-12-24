import { expect, test } from "vitest";
import { BoardDoc, type BoardNode, boxOf } from "./model.ts";
import { pagesOf } from "./pages.ts";
import { still } from "./still.ts";
import { stopsOf } from "./stops.ts";
import { iid, item, thing } from "./testing/gen.ts";

const frame = (id: string, x: number, y: number, w = 400, h = 300): BoardNode =>
  thing(id, { x, y, w, h, frame: { title: id } });
const held = (id: string, by: BoardNode, over = {}): BoardNode =>
  thing(id, { x: by.x + 10, y: by.y + 10, w: 50, h: 50, frameId: by.id, ...over });
const of = (nodes: BoardNode[]) => pagesOf(BoardDoc.of(nodes), boxOf);
const shown = (nodes: BoardNode[]) =>
  of(nodes).pages.map((p) => [p.frame?.id ?? null, p.nodes.map((n) => n.id)]);

test("the pages are what Present shows, in its order", () => {
  const [a, b, c] = [frame("a", 900, 420), frame("b", 0, 30), frame("c", 450, 0)];
  const nodes = [a, b, c, held("in-a", a), held("in-b", b), held("in-c", c), frame("none", 0, 900)];
  const { stops } = stopsOf(BoardDoc.of(nodes), boxOf);
  expect(shown(nodes)).toEqual(stops.map((s) => [s.id, [...s.things]]));
  expect(shown(nodes).map(([id]) => id)).toEqual(["b", "c", "a"]);
});

test("a page has nothing of its neighbors, and the frame it is does not stand on it", () => {
  const [a, b] = [frame("a", 0, 0), frame("b", 450, 0)];
  const [first, second] = of([a, b, held("over", a, { x: 300, w: 300 }), held("in-b", b)]).pages;
  expect(first?.nodes.map((n) => [n.id, n.frameId])).toEqual([["over", undefined]]);
  expect(second?.nodes.map((n) => n.id)).toEqual(["in-b"]);
  expect(first?.box).toEqual({ x: 0, y: 0, w: 400, h: 300 });
});

test("things keep the order they are painted in, also what only lies in the frame", () => {
  const a = { ...frame("a", 0, 0), z: 5 };
  const nodes = [
    thing("under", { x: 20, y: 20, w: 50, h: 50, z: 1 }),
    a,
    held("late", a, { z: 90 }),
    held("early", a, { z: 2 }),
    thing("on-top", { x: 20, y: 20, w: 50, h: 50, z: 6 }),
  ];
  const [page] = of(nodes).pages;
  expect(page?.nodes.map((n) => n.id)).toEqual(["under", "early", "late", "on-top"]);
  // Without the frame they are painted by `z` alone.
  expect([...BoardDoc.of(page?.nodes ?? []).paint]).toEqual(page?.nodes.map((n) => n.id));
});

test("a frame in another is seen there, with what it holds, and has its page after it", () => {
  const outer = frame("outer", 0, 0, 1000, 800);
  const inner = { ...frame("inner", 100, 100, 200, 100), z: 2 };
  expect(shown([outer, inner, held("in-outer", outer), held("in-inner", inner)])).toEqual([
    ["outer", ["in-outer", "inner", "in-inner"]],
    ["inner", ["in-inner"]],
  ]);
});

test("a board without frames is one page, and an empty one has none", () => {
  const { pages, outside } = of([thing("a"), thing("b", { x: 200 })]);
  expect(pages.map((p) => [p.frame, p.box, p.nodes.length])).toEqual([[null, null, 2]]);
  expect(outside).toBe(0);
  expect(of([])).toEqual({ pages: [], outside: 0 });
});

test("what lies outside every frame is counted, but for the place of a deleted item", () => {
  const a = frame("a", 0, 0);
  const gone = thing("gone", { x: 2000, item: { itemId: iid("none") } });
  const empty = thing("empty", { x: 2200, item: {} });
  const there = thing("there", { x: 2400, item: { itemId: iid("i") } });
  const nodes = [a, held("in-a", a), thing("note", { x: 1000 }), gone, empty, there];
  expect(pagesOf(BoardDoc.of(nodes, [item("i")]), boxOf).outside).toBe(2);
});

test("a page is as large as its frame, a point for a px, and a very long one is drawn smaller", () => {
  const at = (w: number, h: number) =>
    still([], { box: { x: 33.5, y: -10, w, h }, scale: 1, maxSide: 14_400 });
  expect(at(1600, 900)).toMatchObject({ width: 1600, height: 900, viewport: { zoom: 1 } });
  expect(at(1000, 28_800)).toMatchObject({ width: 500, height: 14_400, viewport: { zoom: 0.5 } });
});
