import { describe, expect, it } from "vitest";
import type { Rect } from "../shell/zoom.ts";
import { arrange, overlay, type Place, type Shape } from "./arrange.ts";

const STAGE = { x: 0, y: 0, w: 1280, h: 800 };
const ROOM = { x: 24, y: 64, w: 1232, h: 688 };
const GAPS = { x: 20, y: 32 };
const WIDE: Shape = { w: 1600, h: 900 };
const BANNER: Shape = { w: 2400, h: 600 };
const TALL: Shape = { w: 900, h: 1400 };
const SQUARE: Shape = { w: 1000, h: 1000 };

const stand = (...shapes: Shape[]) => arrange(shapes, ROOM, STAGE, GAPS);
const beside = ([a, b]: Place[]) => (b?.at.x ?? 0) >= (a?.at.x ?? 0) + (a?.at.w ?? 0);
const over = ([a, b]: Place[]) => (b?.at.y ?? 0) >= (a?.at.y ?? 0) + (a?.at.h ?? 0);
const within = (a: Rect, b: Rect) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
const apart = (a: Rect, b: Rect) =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe("where pictures stand to be compared", () => {
  it("two tall ones stand beside each other at one height, two banners over each other at one width", () => {
    const tall = stand(TALL, TALL);
    expect(beside(tall)).toBe(true);
    expect(tall[0]?.at.h).toBe(ROOM.h);
    expect(tall[1]?.at.h).toBe(ROOM.h);
    const banners = stand(BANNER, BANNER);
    expect(over(banners)).toBe(true);
    expect(banners[0]?.at.w).toBe(banners[1]?.at.w);
  });

  it("goes by the window as well: what stood side by side stands one over the other in a narrow one", () => {
    expect(beside(stand(SQUARE, SQUARE))).toBe(true);
    const narrow = { x: 0, y: 0, w: 500, h: 800 };
    const room = { x: 24, y: 64, w: 452, h: 688 };
    expect(over(arrange([SQUARE, SQUARE], room, narrow, GAPS))).toBe(true);
  });

  it("four of one shape stand two by two, each as large as the others", () => {
    const four = stand(WIDE, WIDE, WIDE, WIDE);
    expect(new Set(four.map((p) => p.at.x)).size).toBe(2);
    expect(new Set(four.map((p) => p.at.y)).size).toBe(2);
    for (const { at } of four) expect(Math.abs(at.w - (four[0]?.at.w ?? 0))).toBeLessThanOrEqual(1);
  });

  it("none is left small so that another can be larger still", () => {
    const three = stand(WIDE, TALL, SQUARE).map(({ at }) => at.w * at.h);
    expect(Math.max(...three) / Math.min(...three)).toBeLessThan(3);
  });

  it("in rows where columns would be hardly larger, so that they are read in order", () => {
    const all = [
      { w: 1600, h: 1000 },
      { w: 1600, h: 996 },
      { w: 1600, h: 1003 },
      { w: 1500, h: 1060 },
    ];
    const room = { x: 24, y: 64, w: 672, h: 708 };
    const at = arrange(all, room, { x: 0, y: 0, w: 720, h: 820 }, GAPS).map((p) => p.at);
    expect(at[0]?.y).toBe(at[1]?.y);
    expect(at[2]?.y).toBe(at[3]?.y);
    expect(at[1]?.x).toBeGreaterThan(at[0]?.x ?? 0);
  });

  it("a banner beside a poster leaves neither of them tiny", () => {
    const places = stand(BANNER, { w: 600, h: 1200 });
    const areas = places.map(({ at }) => at.w * at.h);
    expect(Math.min(...areas)).toBeGreaterThan(0.15 * ROOM.w * ROOM.h);
  });

  it("a small picture is not drawn wider than it may be, and leaves the rest to the others", () => {
    const [icon, photo] = stand({ w: 32, h: 32, most: 256 }, WIDE);
    expect(icon?.at.w).toBeLessThanOrEqual(256);
    expect(photo?.at.w).toBeGreaterThan(900);
  });

  it("whatever they are: all in the room, whole, in order, none over another, and the stage is shared out", () => {
    const shapes = [WIDE, BANNER, TALL, SQUARE, { w: 40, h: 4000 }, { w: 5000, h: 30 }];
    for (const [w, h] of [
      [1280, 800],
      [480, 700],
      [2400, 500],
    ] as const) {
      const stage = { x: 0, y: 0, w, h };
      const room = { x: 24, y: 64, w: w - 48, h: h - 112 };
      for (const a of shapes)
        for (const b of shapes)
          for (const rest of [[], [a], [a, b]]) {
            const all = [a, b, ...rest];
            const places = arrange(all, room, stage, GAPS);
            expect(places).toHaveLength(all.length);
            places.forEach(({ at, pane }, i) => {
              expect(within(at, room)).toBe(true);
              expect(within(at, pane)).toBe(true);
              for (const other of places.slice(i + 1)) {
                expect(apart(at, other.at)).toBe(true);
                expect(apart(pane, other.pane)).toBe(true);
              }
            });
            // All but the lines of ground between them.
            const seen = places.reduce((n, { pane }) => n + pane.w * pane.h, 0);
            expect(w * h - seen).toBeLessThan(6 * (all.length - 1) * Math.max(w, h) + w + h);
          }
    }
  });
});

describe("two over each other", () => {
  it("lie at one width from one top, however high each is, and all of both is in the room", () => {
    const { all, at } = overlay([WIDE, TALL], ROOM);
    expect(at[0].w).toBe(at[1].w);
    expect(at[0].y).toBe(at[1].y);
    expect(at[1].h).toBe(all.h);
    expect(at[0].h).toBeLessThan(all.h);
    expect(within(all, ROOM)).toBe(true);
  });
});
