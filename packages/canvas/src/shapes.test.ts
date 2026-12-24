import { describe, expect, it } from "vitest";
import {
  arrowBounds,
  arrowOf,
  bendThrough,
  boxOfArrow,
  controlOf,
  distanceTo,
  eighths,
  middleOf,
} from "./arrow.ts";
import { cropUnder, filledPart, shownPart, wholePicture, withinPicture } from "./crop.ts";

describe("cropping", () => {
  const box = { x: 100, y: 100, w: 400, h: 200 };

  it("knows the whole picture under a box, also where the shapes differ", () => {
    expect(wholePicture(box, undefined, 2)).toEqual(box);
    // A square picture in a 2 by 1 box shows its middle half.
    expect(shownPart(box, undefined, 1)).toEqual({ x: 0, y: 0.25, w: 1, h: 0.5 });
    expect(wholePicture(box, undefined, 1)).toEqual({ x: 100, y: 0, w: 400, h: 400 });
    const crop = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
    expect(wholePicture(box, crop, 2)).toEqual({ x: -300, y: 100, w: 800, h: 400 });
  });

  it("starts from the picture that is whole on its tile, not from the box around it", () => {
    const square = filledPart(box, undefined, 1, true);
    expect(square).toEqual({ x: 200, y: 100, w: 200, h: 200 });
    expect(wholePicture(square, undefined, 1)).toEqual(square);
    // One that is cut to its box, one that was cropped, and one of the box's own shape fill it.
    expect(filledPart(box, undefined, 1, false)).toBe(box);
    expect(filledPart(box, { x: 0, y: 0, w: 1, h: 0.5 }, 1, true)).toBe(box);
    expect(filledPart(box, undefined, 2, true)).toBe(box);
  });

  it("keeps the picture still: the crop of a box is the box again", () => {
    const picture = { x: 40, y: 60, w: 900, h: 300 };
    const crop = cropUnder(box, picture);
    const back = wholePicture(box, crop ?? undefined, 3);
    for (const key of ["x", "y", "w", "h"] as const) expect(back[key]).toBeCloseTo(picture[key], 6);
  });

  it("stops at the picture's edge, and is no crop at all there", () => {
    const picture = { x: 100, y: 100, w: 400, h: 200 };
    const wide = withinPicture({ x: 50, y: 100, w: 600, h: 200 }, picture);
    expect(wide).toEqual(picture);
    expect(cropUnder({ ...picture, x: 100.004, w: 399.99 }, picture)).toBeNull();
    expect(cropUnder({ ...picture, w: 200 }, picture)).toEqual({ x: 0, y: 0, w: 0.5, h: 1 });
  });
});

describe("arrows", () => {
  it.each([
    [0, 0, 80, 60, "top_left"],
    [80, 0, 0, 60, "top_right"],
    [0, 60, 80, 0, "bottom_left"],
    [80, 60, 0, 0, "bottom_right"],
    [0, 50, 90, 50, "top_left"],
  ])("from (%i, %i) to (%i, %i) starts %s", (x0, y0, x1, y1, start) => {
    const [from, to] = [
      { x: x0, y: y0 },
      { x: x1, y: y1 },
    ];
    const said = boxOfArrow(from, to);
    expect(said.start).toBe(start);
    expect(arrowOf(said.box, { start: said.start, bend: 0 })).toEqual({ from, to, bend: 0 });
  });

  it("bow as the contract says, and can be bent through a point", () => {
    // To the right of its direction: an arrow going right bows down.
    const a = { from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, bend: 0.2 };
    expect(controlOf(a)).toEqual({ x: 50, y: 20 });
    expect(middleOf(a)).toEqual({ x: 50, y: 10 });
    expect(bendThrough(a.from, a.to, { x: 60, y: 10 })).toBeCloseTo(0.2, 9);
    expect(bendThrough(a.from, a.to, { x: 60, y: 3 }, 4)).toBe(0);
    expect(bendThrough(a.from, a.to, { x: 50, y: 900 })).toBe(1);
    expect(bendThrough(a.from, a.from, { x: 1, y: 1 })).toBe(0);
  });

  it("are pressed by their line, not their box", () => {
    const a = { from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, bend: 0.4 };
    expect(distanceTo(a, { x: 50, y: 20 })).toBeCloseTo(0, 1);
    expect(distanceTo(a, { x: 50, y: 0 })).toBeGreaterThan(15);
    expect(distanceTo(a, { x: 130, y: 0 })).toBeCloseTo(30, 6);
  });

  it("reach out of their box when bowed", () => {
    const b = arrowBounds({ from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, bend: 0.4 });
    expect(b.y + b.h).toBeGreaterThan(20);
    expect(b.y).toBeGreaterThan(-12);
  });

  it("hold to eighths of a turn", () => {
    const p = eighths({ x: 10, y: 10 }, { x: 110, y: 18 });
    expect(p.y).toBeCloseTo(10, 9);
    const q = eighths({ x: 0, y: 0 }, { x: 90, y: 110 });
    expect(q.x).toBeCloseTo(q.y, 9);
  });
});
