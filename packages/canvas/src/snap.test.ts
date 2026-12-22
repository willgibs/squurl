import { describe, expect, it } from "vitest";
import { Snapper, snappedResize } from "./snap.ts";

const ALL = { x: ["start", "middle", "end"], y: ["start", "middle", "end"] } as const;
const b = (x: number, y: number, w = 100, h = 100) => ({ x, y, w, h });

describe("lining up", () => {
  it("brings the nearest edge or middle together, and says with a line where", () => {
    const s = new Snapper([b(0, 0), b(300, 500, 50, 50)]).snap(b(4, 300), 6, ALL);
    expect([s.dx, s.dy]).toEqual([-4, 0]);
    expect(s.lines).toEqual([
      { axis: "x", at: 0, from: 0, to: 400 },
      { axis: "x", at: 100, from: 0, to: 400 },
    ]);
  });

  it("never brings an edge to a middle", () => {
    expect(new Snapper([b(0, 0)]).snap(b(52, 300), 6, ALL).dx).toBe(0);
  });

  it("lines up middles of things of different sizes, and leaves far ones alone", () => {
    const snapper = new Snapper([b(0, 0, 200, 40)]);
    const s = snapper.snap(b(78, 300, 50, 50), 6, ALL);
    expect(s.dx).toBe(-3);
    expect(s.lines).toEqual([{ axis: "x", at: 100, from: 0, to: 350 }]);
    expect(snapper.snap(b(70, 300, 50, 50), 4, ALL).dx).toBe(0);
  });
});

describe("equal spaces", () => {
  const row = [b(0, 0), b(130, 0)];

  it("continue a row at its own spacing, and mark each space", () => {
    const s = new Snapper(row).snap(b(263, 10), 6, { x: ALL.x });
    expect(s.dx).toBe(-3);
    expect(s.gaps.map((g) => [g.from, g.to])).toEqual([
      [230, 260],
      [100, 130],
    ]);
  });

  it("put a thing in the middle of a wider space", () => {
    const s = new Snapper([b(0, 0), b(400, 0)]).snap(b(204, 0, 90, 100), 6, { x: ALL.x });
    expect(s.dx).toBe(1);
    expect(s.gaps).toHaveLength(2);
  });

  it("use the board's usual space, 16 where there is none, up and down too", () => {
    expect(new Snapper([]).usual).toBe(16);
    const s = new Snapper([b(0, 0)]).snap(b(0, 118), 6, ALL);
    expect([s.dx, s.dy]).toEqual([0, -2]);
    expect(s.gaps).toEqual([{ axis: "y", from: 100, to: 116, at: 50 }]);
    const wide = new Snapper([b(0, 0), b(124, 0), b(248, 0), b(0, 300)]);
    expect(wide.usual).toBe(24);
    expect(wide.snap(b(0, 422, 80, 80), 6, { y: ALL.y }).dy).toBe(2);
  });

  it("keep the usual space from the edge of the frame a thing is in", () => {
    const s = new Snapper([{ ...b(0, 0, 500, 400), frame: true }]).snap(b(18, 200), 6, ALL);
    expect(s.dx).toBe(-2);
    expect(s.gaps[0]).toMatchObject({ axis: "x", from: 0, to: 16 });
  });
});

describe("a resize", () => {
  it("brings the edge it moves to a stop and nothing else", () => {
    const { box } = snappedResize(b(0, 200), "e", 47, 0, {}, new Snapper([b(50, 0)]), 6);
    expect(box).toEqual(b(0, 200, 150, 100));
  });

  it("keeps the shape while one edge stops", () => {
    const start = b(0, 200, 200, 100);
    const { box, snap } = snappedResize(
      start,
      "se",
      97,
      48,
      { ratio: 2 },
      new Snapper([b(0, 0, 300, 50)]),
      6,
    );
    expect(box).toEqual({ x: 0, y: 200, w: 300, h: 150 });
    expect(snap.lines.some((l) => l.axis === "x" && l.at === 300)).toBe(true);
  });
});
