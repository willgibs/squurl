import { describe, expect, it } from "vitest";
import { freePlace, type Taken, takenOn } from "./free.ts";
import { containsBox, inflate, intersects } from "./geometry.ts";
import { BoardDoc, type BoardNode, type Box, boxOf, type NodeID } from "./model.ts";

const box = (x: number, y: number, w: number, h: number): Taken => ({ box: { x, y, w, h } });
const frame = (x: number, y: number, w: number, h: number): Taken => ({
  box: { x, y, w, h },
  inside: true,
});
const size = { w: 100, h: 40 };
const clear = (at: Box, taken: readonly Taken[], gap: number) =>
  taken.every(
    ({ box: b, inside }) =>
      !intersects(inflate(at, gap - 0.51), b) ||
      (inside && containsBox(b, inflate(at, gap - 0.51))),
  );

describe("a free place", () => {
  it("is where it was asked for when nothing is there", () => {
    expect(freePlace([], size, { x: 500, y: 300 }, 16)).toEqual({ x: 450, y: 280, ...size });
    expect(freePlace([box(0, 0, 50, 50)], size, { x: 500, y: 300 }, 16)).toEqual({
      x: 450,
      y: 280,
      ...size,
    });
  });

  it("is beside what lies there, on the side that is nearest", () => {
    const one = [box(0, 0, 400, 300)];
    // From near its lower edge, below it; from near its right edge, to the right of it.
    expect(freePlace(one, size, { x: 200, y: 290 }, 16)).toEqual({ x: 150, y: 316, ...size });
    expect(freePlace(one, size, { x: 390, y: 150 }, 16)).toEqual({ x: 416, y: 130, ...size });
  });

  it("is in a gap that is wide enough, and passes over one that is not", () => {
    const wide = [box(0, 0, 400, 300), box(0, 372, 400, 300)];
    expect(freePlace(wide, size, { x: 200, y: 280 }, 16).y).toBe(316);
    const narrow = [box(0, 0, 400, 300), box(0, 360, 400, 300)];
    const at = freePlace(narrow, size, { x: 200, y: 280 }, 16);
    expect(clear(at, narrow, 16)).toBe(true);
    expect(at.y).not.toBe(316);
  });

  it("is wholly in a frame or wholly out of it, never across its edge nor on its title", () => {
    const roomy = [frame(0, 0, 600, 400)];
    expect(freePlace(roomy, size, { x: 300, y: 200 }, 16)).toEqual({ x: 250, y: 180, ...size });
    expect(freePlace(roomy, size, { x: 595, y: 200 }, 16)).toEqual({ x: 484, y: 180, ...size });
    const small = [frame(0, 0, 90, 60)];
    expect(clear(freePlace(small, size, { x: 45, y: 30 }, 16), small, 16)).toBe(true);
    const doc = BoardDoc.of([
      { id: "nod_1" as NodeID, x: 0, y: 0, w: 600, h: 400, z: 1, frame: { title: "Cover" } },
    ] as BoardNode[]);
    const titled = takenOn(doc, boxOf);
    expect(freePlace(titled, size, { x: 300, y: -20 }, 16).y).toBeLessThanOrEqual(-34 - 16 - 40);
  });

  it("covers nothing on a heap, and nothing nearer would have done", () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let round = 0; round < 40; round++) {
      const heap = Array.from({ length: 60 }, () =>
        box(rnd() * 1200, rnd() * 800, 40 + rnd() * 200, 40 + rnd() * 200),
      );
      const at = { x: rnd() * 1200, y: rnd() * 800 };
      const found = freePlace(heap, size, at, 16);
      expect(clear(found, heap, 16)).toBe(true);
      const far = Math.hypot(found.x + 50 - at.x, found.y + 20 - at.y);
      for (let x = -200; x < 1500; x += 13) {
        for (let y = -200; y < 1100; y += 13) {
          if (Math.hypot(x - at.x, y - at.y) > far - 2) continue;
          expect(clear({ x: x - 50, y: y - 20, ...size }, heap, 16.6)).toBe(false);
        }
      }
    }
  });

  it("is found on a full board", () => {
    const heap = Array.from({ length: 5000 }, (_, i) =>
      box((i * 7919) % 9000, (i * 104729) % 6000, 150, 110),
    );
    const found = freePlace(heap, size, { x: 4500, y: 3000 }, 16);
    expect(clear(found, heap, 16)).toBe(true);
  });
});
