import { describe, expect, it } from "vitest";
import { fitScale, openingRect, type Rect, type Stage, viewRect } from "../shell/zoom.ts";
import {
  beside,
  between,
  byKey,
  CROP,
  clearness,
  cropOf,
  type Frame,
  frameIn,
  frameOf,
  frameWords,
  gripAt,
  keyWords,
  moved,
  partAt,
  pulled,
  pushed,
  rectOn,
  showsCorner,
  viewOf,
} from "./places.ts";

const frame = (x: number, y: number, width: number, height: number): Frame => ({
  x,
  y,
  width,
  height,
});
const STAGE: Stage = { w: 1440, h: 900, inspector: 304 };
const POSTER = { w: 1846, h: 2400 };

describe("a frame from the screen", () => {
  const on: Rect = { x: 100, y: 50, w: 300, h: 700 };
  it("is cut at the picture's edges, and never reaches past one", () => {
    expect(frameOf({ x: 0, y: 0, w: 1000, h: 1000 }, on)).toEqual(frame(0, 0, 1, 1));
    for (let i = 0; i < 500; i++) {
      const x = 100 + ((i * 7919) % 2999) / 10;
      const w = ((i * 104729) % 4001) / 10;
      const f = frameOf({ x, y: 50, w, h: 700 }, on);
      expect(Math.round((f.x + f.width) * 1e6)).toBeLessThanOrEqual(1e6);
      expect(f.width).toBeGreaterThan(0);
      expect(Math.round(f.x * 1e6) / 1e6).toBe(f.x);
    }
  });
  it("comes back to the px it was drawn at", () => {
    const r = { x: 133, y: 260, w: 41, h: 77 };
    const back = rectOn(frameOf(r, on), on);
    for (const side of ["x", "y", "w", "h"] as const) expect(back[side]).toBeCloseTo(r[side], 2);
  });
  it("starts at the edge where the drag began beside the picture, in any direction", () => {
    expect(between({ x: 20, y: 400 }, { x: 250, y: 50 }, on)).toEqual(frame(0, 0, 0.5, 0.5));
  });
});

describe("going there", () => {
  const near = (f: Frame, s = STAGE, n: Parameters<typeof viewOf>[1] = POSTER) => {
    const v = viewOf(f, n, s);
    return { k: v.k, r: rectOn(f, viewRect(v, n)) };
  };
  it("gives a part about half of the room, in its middle", () => {
    const { k, r } = near(frame(0.4, 0.4, 0.2, 0.2));
    expect(k).toBeCloseTo(450 / 480);
    expect(r.h).toBeCloseTo(450);
    expect(r.x + r.w / 2).toBeCloseTo((1440 - 304) / 2);
    expect(r.y + r.h / 2).toBeCloseTo(450);
  });
  it("stops short of the zoom where pixels are squares, and lets a page go on", () => {
    const tiny = frame(0.5, 0.5, 0.004, 0.004);
    expect(near(tiny).k).toBeLessThan(2);
    expect(near(tiny).k).toBeGreaterThan(1.99);
    const page = { ...POSTER, paper: { most: 8, pages: 3 } };
    expect(near(tiny, STAGE, page).k).toBe(8);
  });
  it("never goes farther out than the picture opens", () => {
    expect(near(frame(0, 0, 1, 1)).k).toBeCloseTo(fitScale(POSTER, STAGE));
    const icon = { w: 32, h: 32 };
    const opens = openingRect(icon, STAGE).w / 32;
    expect(near(frame(0, 0, 0.5, 0.5), STAGE, icon).k).toBe(opens);
  });
  it("keeps the picture's own edge in the room for a part that touches it", () => {
    const { r } = near(frame(0, 0, 0.1, 0.1));
    expect(r.x).toBeCloseTo(24);
    expect(r.y).toBeCloseTo(64);
  });
});

describe("under the pointer", () => {
  const on: Rect = { x: 0, y: 0, w: 1000, h: 1000 };
  const part = (id: number, f: Frame) => ({ id, place: f });
  it("finds the smallest of those that lie in one another, by its corners too", () => {
    const parts = [part(1, frame(0, 0, 1, 1)), part(2, frame(0.4, 0.4, 0.2, 0.2))];
    expect(partAt({ x: 500, y: 500 }, parts, on)?.id).toBe(2);
    expect(partAt({ x: 397, y: 500 }, parts, on)?.id).toBe(2);
    expect(partAt({ x: 390, y: 500 }, parts, on)?.id).toBe(1);
    expect(partAt({ x: 1010, y: 500 }, parts, on)).toBeUndefined();
  });
  it("knows a part by its corners: with none in sight it is not there to be pressed", () => {
    const room = { x: 0, y: 0, w: 500, h: 400 };
    expect(showsCorner({ x: 100, y: 100, w: 900, h: 900 }, room)).toBe(true);
    expect(showsCorner({ x: -10, y: -10, w: 900, h: 900 }, room)).toBe(false);
    // Its side is in sight, and none of its corners.
    expect(showsCorner({ x: 100, y: -10, w: 900, h: 900 }, room)).toBe(false);
  });
  it("shows all of a dozen, and of more the six nearest at most", () => {
    const row = (n: number) =>
      Array.from({ length: n }, (_, i) => part(i, frame(i * 0.02, 0.5, 0.01, 0.01)));
    expect(clearness(null, row(12), on)).toEqual(row(12).map(() => 1));
    const clear = clearness({ x: 100, y: 505 }, row(50), on);
    expect(clear.filter((c) => c > 0)).toHaveLength(6);
    expect(clear[5]).toBe(1);
    expect(clearness(null, row(13), on).every((c) => c === 0)).toBe(true);
    // Far from all of them there is none.
    expect(clearness({ x: 100, y: 900 }, row(50), on).every((c) => c === 0)).toBe(true);
    // Of many at one place no more than six.
    const heap = Array.from({ length: 40 }, (_, i) => part(i, frame(0.1, 0.1, 0.1, 0.1)));
    expect(clearness({ x: 150, y: 150 }, heap, on).filter((c) => c > 0)).toHaveLength(6);
  });
});

describe("a crop", () => {
  const inCrop = (f: Frame, n: { w: number; h: number }) => {
    const c = cropOf(f, n);
    return { c, r: rectOn(f, c.picture) };
  };
  const cases: [string, Frame, { w: number; h: number }][] = [
    ["any", frame(0.66, 0.62, 0.15, 0.095), POSTER],
    ["a flat one", frame(0.1, 0.5, 0.8, 0.004), POSTER],
    ["a narrow one", frame(0.5, 0.05, 0.004, 0.9), POSTER],
    ["the whole picture", frame(0, 0, 1, 1), POSTER],
    ["the whole of a very wide picture", frame(0, 0, 1, 1), { w: 8000, h: 300 }],
    ["the whole of a very tall one", frame(0, 0, 1, 1), { w: 300, h: 9000 }],
    ["each edge", frame(0.95, 0.95, 0.05, 0.05), POSTER],
    ["a few pixels", frame(0.5, 0.5, 0.002, 0.002), POSTER],
  ];
  it.each(cases)("shows all of %s", (_, f, n) => {
    const { c, r } = inCrop(f, n);
    expect(c.high).toBeGreaterThanOrEqual(CROP.least);
    expect(c.high).toBeLessThanOrEqual(CROP.most);
    expect(r.x).toBeGreaterThanOrEqual(-0.01);
    expect(r.y).toBeGreaterThanOrEqual(-0.01);
    expect(r.x + r.w).toBeLessThanOrEqual(CROP.wide + 0.01);
    expect(r.y + r.h).toBeLessThanOrEqual(c.high + 0.01);
  });
  it("shows nothing beside the picture where the picture is large enough", () => {
    const { picture, high } = cropOf(frame(0.95, 0.95, 0.05, 0.05), POSTER);
    expect(picture.x + picture.w).toBeCloseTo(CROP.wide);
    expect(picture.y + picture.h).toBeCloseTo(high);
  });
  it("shows a few pixels with the picture around them, not as four squares", () => {
    const { r } = inCrop(frame(0.5, 0.5, 0.002, 0.002), POSTER);
    expect(r.w).toBeLessThan(16);
  });
});

describe("a frame in the hand", () => {
  const on: Rect = { x: 100, y: 100, w: 1000, h: 500 };
  const key = (k: string, shiftKey = false, altKey = false) => ({ key: k, shiftKey, altKey });
  it("starts in the middle of what is seen, a quarter wide", () => {
    expect(frameIn({ x: 0, y: 0, w: 1440, h: 900 }, on)).toEqual(frame(0.375, 0.25, 0.25, 0.5));
    // Zoomed in, the middle of the window and not of the picture.
    const f = frameIn({ x: 0, y: 0, w: 1000, h: 1000 }, { x: 0, y: 0, w: 4000, h: 4000 });
    expect(f.x + f.width / 2).toBeCloseTo(0.125);
  });
  it("moves and sizes by arrows, finer with Option, and stays on the picture", () => {
    const f = frame(0.4, 0.4, 0.2, 0.2);
    expect(byKey(f, key("ArrowRight"), on)?.x).toBeCloseTo(0.412);
    expect(byKey(f, key("ArrowRight", false, true), on)?.x).toBeCloseTo(0.401);
    expect(byKey(f, key("ArrowDown", true), on)).toMatchObject({ x: 0.4, y: 0.4, width: 0.2 });
    expect(byKey(f, key("ArrowDown", true), on)?.height).toBeCloseTo(0.224);
    expect(byKey(frame(0.8, 0, 0.2, 0.2), key("ArrowRight"), on)?.x).toBe(0.8);
    // At the edge it grows the other way, until it is as wide as the picture.
    const wider = byKey(frame(0.8, 0, 0.2, 0.2), key("ArrowRight", true), on);
    expect(wider?.x).toBeCloseTo(0.788);
    expect(wider?.width).toBeCloseTo(0.212);
    let all = f;
    for (let i = 0; i < 200; i++) all = byKey(all, key("ArrowRight", true), on) as Frame;
    expect(all).toMatchObject({ x: 0, width: 1 });
    for (let i = 0; i < 200; i++) all = byKey(all, key("ArrowLeft", true), on) as Frame;
    expect(all.width * on.w).toBeCloseTo(6);
    expect(byKey(f, key("Enter"), on)).toBeNull();
  });
  it("is held by a side, a corner or all of it, a tiny one too", () => {
    const r = { x: 200, y: 200, w: 200, h: 100 };
    expect(gripAt({ x: 195, y: 205 }, r)).toEqual({ x: -1, y: -1 });
    expect(gripAt({ x: 300, y: 250 }, r)).toEqual({ x: 0, y: 0 });
    expect(gripAt({ x: 300, y: 305 }, r)).toEqual({ x: 0, y: 1 });
    expect(gripAt({ x: 420, y: 250 }, r)).toBeNull();
    expect(gripAt({ x: 206, y: 206 }, { x: 200, y: 200, w: 12, h: 12 })).toEqual({ x: 0, y: 0 });
  });
  it("turns over when a side is drawn past the other, and moves whole", () => {
    const f = frame(0.4, 0.4, 0.2, 0.2);
    expect(pulled(f, { x: -1, y: 0 }, 300, 0, on)).toEqual(frame(0.6, 0.4, 0.1, 0.2));
    expect(moved(f, 900, -900, on)).toEqual(frame(0.8, 0, 0.2, 0.2));
  });
  it("pushes the picture as it nears the room's edge", () => {
    const room = { x: 0, y: 0, w: 500, h: 500 };
    expect(pushed({ x: 200, y: 200, w: 50, h: 50 }, room)).toEqual({ x: 0, y: 0 });
    expect(pushed({ x: 460, y: 10, w: 50, h: 50 }, room)).toEqual({ x: -42, y: 22 });
  });
});

describe("what stands beside a part", () => {
  // Below the view's controls.
  const room = { x: 0, y: 60, w: 1136, h: 816 };
  const on = { x: 265, y: 64, w: 606, h: 788 };
  const field = { w: 280, h: 38 };
  it("stands under it, over it at the foot, and from its right edge where there is no room", () => {
    expect(beside({ x: 300, y: 200, w: 100, h: 50 }, field, room, on)).toEqual({ x: 296, y: 264 });
    expect(beside({ x: 300, y: 780, w: 100, h: 50 }, field, room, on)).toEqual({ x: 296, y: 728 });
    expect(beside({ x: 900, y: 200, w: 100, h: 50 }, field, room, on)).toEqual({ x: 724, y: 264 });
  });
  it("keeps to the picture where that has room for it", () => {
    // From the part's left edge it would hang over the picture's right one.
    expect(beside({ x: 700, y: 200, w: 100, h: 50 }, field, room, on)).toEqual({ x: 524, y: 264 });
    // A picture narrower than the words: from the left as ever.
    const icon = { x: 500, y: 300, w: 128, h: 128 };
    expect(beside({ x: 520, y: 320, w: 40, h: 40 }, field, room, icon).x).toBe(516);
  });
  it("stands inside a part that leaves no room around it", () => {
    const p = beside(on, field, room, on);
    expect(p.y + field.h).toBeLessThan(on.y + on.h);
    expect(p.y).toBeGreaterThan(on.y);
  });
});

describe("where it is, in words", () => {
  it("says its size and its place", () => {
    expect(frameWords(frame(0.02, 0.05, 0.24, 0.31))).toBe(
      "a quarter wide, a third high, at the top left",
    );
    expect(frameWords(frame(0.4, 0.4, 0.2, 0.2))).toBe("a fifth wide, a fifth high, in the middle");
    expect(frameWords(frame(0, 0.8, 1, 0.1))).toBe(
      "as wide as the picture, a tenth high, at the bottom",
    );
    expect(frameWords(frame(0, 0, 1, 1))).toBe("the whole picture");
    expect(frameWords(frame(0.9, 0.5, 0.001, 0.001))).toBe(
      "a hundredth wide, a hundredth high, at the right",
    );
  });
});

it("a key says where the frame is once that is another place, and else which way it went", () => {
  const was = frame(0.4, 0.4, 0.2, 0.2);
  const key = (k: string, shiftKey = false) => ({ key: k, shiftKey });
  expect(keyWords(was, frame(0.401, 0.4, 0.2, 0.2), key("ArrowRight"))).toBe("Right");
  expect(keyWords(was, frame(0.4, 0.4, 0.201, 0.2), key("ArrowRight", true))).toBe("Wider");
  expect(keyWords(was, frame(0.4, 0.8, 0.2, 0.2), key("ArrowDown"))).toBe(
    frameWords(frame(0.4, 0.8, 0.2, 0.2)),
  );
  const corner = frame(0, 0, 0.2, 0.2);
  expect(keyWords(corner, corner, key("ArrowLeft"))).toBe("It goes no further, at the top left");
});
