import type { BoardNode, NodeID } from "@squurl/api/types";
import { describe, expect, test } from "vitest";
import { pixelsFor } from "./nodes.ts";
import { type StillWanted, shownOn, still } from "./still.ts";

const id = (name: string) => `nod_${name}` as NodeID;
const box = (name: string, x: number, y: number, w: number, h: number, more = {}): BoardNode =>
  ({ id: id(name), x, y, w, h, z: 1, color: { color: "#112233" }, ...more }) as BoardNode;
const frame = (name: string, x: number, y: number, w: number, h: number, title = ""): BoardNode =>
  ({ id: id(name), x, y, w, h, z: 1, frame: { title } }) as BoardNode;
const want = (more: Partial<StillWanted> = {}): StillWanted => ({
  scale: 1,
  maxSide: 8192,
  ...more,
});
/** Where a point of the board comes in the picture. */
const at = (s: NonNullable<ReturnType<typeof still>>, x: number, y: number) => [
  (x * s.viewport.zoom + s.viewport.x) * s.density,
  (y * s.viewport.zoom + s.viewport.y) * s.density,
];

describe("a whole board", () => {
  test("has 64 around its things, and more around a large one", () => {
    const small = still([box("a", 100, 50, 800, 400)], want());
    expect(small).toMatchObject({ width: 928, height: 528, scale: 1, density: 1 });
    expect(at(small as never, 100, 50)).toEqual([64, 64]);
    const large = still([box("a", 0, 0, 6000, 3000)], want());
    expect(large).toMatchObject({ width: 6360, height: 3360 });
  });

  test("is drawn at its own size on a denser page, and smaller by standing further off", () => {
    const things = [box("a", 0, 0, 500, 300)];
    const three = still(things, want({ scale: 3 }));
    expect(three).toMatchObject({ width: 1884, height: 1284, density: 3, viewport: { zoom: 1 } });
    const half = still(things, want({ scale: 0.5 }));
    expect(half).toMatchObject({ width: 314, height: 214, density: 1, viewport: { zoom: 0.5 } });
  });

  test("has no side longer than asked, a frame's title counted, and says at which scale", () => {
    const things = [frame("f", 0, 0, 4000, 5000, "Cover"), box("a", 4500, 0, 900, 900)];
    for (const maxSide of [64, 700, 1536, 8192]) {
      const s = still(things, want({ scale: 3, maxSide }));
      expect(Math.max(s?.width ?? 0, s?.height ?? 0)).toBeLessThanOrEqual(maxSide);
      expect(Math.max(s?.width ?? 0, s?.height ?? 0)).toBeGreaterThan(maxSide * 0.98);
      expect(s?.scale).toBeLessThan(3);
    }
  });

  test("leaves room for a title above the topmost frame at any scale", () => {
    for (const scale of [0.05, 0.4, 1, 2]) {
      const s = still([frame("f", 0, 0, 3000, 2000, "Cover")], want({ scale }));
      if (!s) throw new Error("no picture");
      const above = (at(s, 0, 0)[1] as number) / s.density;
      const title = Math.max(11, 16 * s.viewport.zoom) * 1.375 + Math.max(5, 10 * s.viewport.zoom);
      expect(above).toBeGreaterThan(title);
    }
  });

  test("holds words as tall as they are drawn, not as their box says", () => {
    const words = { ...box("w", 0, 0, 300, 20), color: undefined, text: { text: "long" } };
    const tall = new Map([[id("w"), 500]]);
    expect(still([words as never], want({ tall }))?.height).toBe(628);
  });

  test("with nothing on it has no picture", () => {
    expect(still([], want())).toBeNull();
  });
});

describe("one frame alone", () => {
  const board = [
    frame("f", 1000.4, 200, 420, 961, "Cover"),
    box("in", 1010, 210, 100, 100, { frameId: id("f") }),
    box("over", 1400, 210, 100, 100, { frameId: id("f") }),
    box("out", 0, 0, 100, 100),
  ];

  test("is a page of its own size: its things, not itself, and nothing beside it", () => {
    const s = still(board, want({ frameId: id("f") }));
    expect(s).toMatchObject({ width: 420, height: 961 });
    expect(s?.nodes.map((n) => n.id)).toEqual([id("in"), id("over")]);
    // Its edge is the picture's, wherever it stands on the board.
    expect(at(s as never, 1000.4, 200)).toEqual([0, 0]);
    expect(still(board, want({ frameId: id("f"), scale: 2 }))).toMatchObject({
      width: 840,
      height: 1922,
    });
  });

  test("is a page with nothing on it too, and no picture when it is not there", () => {
    expect(still([frame("e", 0, 0, 200, 100)], want({ frameId: id("e") }))).toMatchObject({
      nodes: [],
      width: 200,
      height: 100,
    });
    expect(still(board, want({ frameId: id("gone") }))).toBeNull();
    expect(shownOn(board).length).toBe(4);
  });
});

test("the page is even and a little over the picture, so that every pixel of it is there", () => {
  for (const scale of [0.31, 1, 1.4771, 2, 3]) {
    for (const w of [301, 777, 1200]) {
      const s = still([box("a", 0, 0, w, 203)], want({ scale }));
      if (!s) throw new Error("no picture");
      expect(s.size.w % 2).toBe(0);
      expect(s.size.h % 2).toBe(0);
      expect(s.size.w * s.density).toBeGreaterThanOrEqual(s.width + 1);
      expect(s.size.h * s.density).toBeGreaterThanOrEqual(s.height + 1);
    }
  }
});

test("a picture cut to its box is asked for at the size its whole takes", () => {
  const item = { id: "itm_a", kind: "image", width: 3000, height: 1000 } as never;
  const place = (w: number, h: number, crop?: object) =>
    ({ ...box("a", 0, 0, w, h), color: undefined, item: { itemId: "itm_a", crop } }) as never;
  expect(pixelsFor(place(300, 100), item, 1)).toBeCloseTo(300);
  // A square out of its middle: the picture is as high as the square, and three times as long.
  expect(pixelsFor(place(200, 200), item, 1)).toBeCloseTo(600);
  expect(pixelsFor(place(300, 100, { x: 0, y: 0, w: 0.5, h: 0.5 }), item, 2)).toBeCloseTo(1200);
  expect(pixelsFor(place(300, 100), item, 40)).toBe(3000);
});
