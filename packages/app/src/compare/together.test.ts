import { describe, expect, it } from "vitest";
import type { Rect } from "../shell/zoom.ts";
import {
  AT_FIT,
  aloneBy,
  aloneZoom,
  between,
  drawnAt,
  IN_LINE,
  leadOf,
  mostOf,
  movedBy,
  stepFrom,
  zoomAt,
} from "./together.ts";

const A: Rect = { x: 24, y: 64, w: 600, h: 400 };
const B: Rect = { x: 700, y: 100, w: 200, h: 500 };
/** The share of a picture that is seen at a share of its frame. */
const seenAt = (frame: Rect, drawn: Rect, x: number, y: number) => [
  (frame.x + frame.w * x - drawn.x) / drawn.w,
  (frame.y + frame.h * y - drawn.y) / drawn.h,
];
const same = (a: number[], b: number[]) =>
  a.forEach((n, i) => {
    expect(n).toBeCloseTo(b[i] as number, 6);
  });

describe("pictures zoomed and moved as one", () => {
  it("what is under the pointer stays there, and every picture shows the same share of itself", () => {
    const p = { x: 24 + 600 * 0.8, y: 64 + 400 * 0.3 };
    let t = zoomAt(AT_FIT, 3, p, A, 8);
    same(seenAt(A, drawnAt(A, A, t), 0.8, 0.3), [0.8, 0.3]);
    t = movedBy(zoomAt(t, 5, { x: 200, y: 200 }, A, 8), -150, 40, A);
    for (const [x, y] of [
      [0, 0],
      [0.5, 0.5],
      [1, 0.2],
    ] as const)
      same(seenAt(A, drawnAt(A, A, t), x, y), seenAt(B, drawnAt(B, B, t), x, y));
  });

  it("goes with the hand, stops at the pictures' edges, and never leaves their places empty", () => {
    const t = zoomAt(AT_FIT, 2, { x: 324, y: 264 }, A, 8);
    const was = drawnAt(A, A, t);
    const now = drawnAt(A, A, movedBy(t, 30, -12, A));
    expect(now.x - was.x).toBeCloseTo(30);
    expect(now.y - was.y).toBeCloseTo(-12);
    const end = movedBy(t, 5000, -5000, A);
    expect(drawnAt(A, A, end).x).toBeCloseTo(A.x);
    const b = drawnAt(B, B, end);
    expect(b.y + b.h).toBeCloseTo(B.y + B.h);
  });

  it("zoomed out to Fit all stand where they stood, wherever they had been moved to", () => {
    const t = movedBy(zoomAt(AT_FIT, 6, { x: 30, y: 70 }, A, 8), -900, 300, A);
    expect(zoomAt(t, 0.4, { x: 500, y: 90 }, A, 8)).toEqual(AT_FIT);
    expect(drawnAt(B, B, AT_FIT)).toEqual(B);
    expect(zoomAt(t, Number.NaN, { x: 0, y: 0 }, A, 8)).toEqual(AT_FIT);
  });

  it("on their way from one zoom to another they are seen as one more zoom, the same in each", () => {
    const from = zoomAt(AT_FIT, 1.5, { x: 100, y: 100 }, A, 8);
    const to = zoomAt(from, 6, { x: 600, y: 300 }, A, 8);
    for (const p of [0, 0.3, 0.8, 1]) {
      const t = between(from, to, p);
      for (const frame of [A, B]) {
        const [a, b, now] = [from, to, t].map((one) => drawnAt(frame, frame, one)) as [
          Rect,
          Rect,
          Rect,
        ];
        same(
          [now.x, now.y, now.w, now.h],
          [
            a.x + (b.x - a.x) * p,
            a.y + (b.y - a.y) * p,
            a.w + (b.w - a.w) * p,
            a.h + (b.h - a.h) * p,
          ],
        );
      }
    }
  });

  it("one moved alone goes with the hand at any zoom, and the others stay", () => {
    const t = zoomAt(AT_FIT, 4, { x: 100, y: 100 }, A, 8);
    const was = drawnAt(A, A, t);
    const moved = aloneBy(IN_LINE, 17, 5, A, t);
    const now = drawnAt(A, A, t, moved);
    expect([now.x - was.x, now.y - was.y]).toEqual([
      expect.closeTo(17) as number,
      expect.closeTo(5) as number,
    ]);
    // Made larger by itself, what is under the pointer stays there.
    const p = { x: 300, y: 222 };
    const larger = drawnAt(A, A, t, aloneZoom(moved, 1.3, p, A, A, t));
    expect(larger.w).toBeCloseTo(now.w * 1.3);
    same([(p.x - larger.x) / larger.w], [(p.x - now.x) / now.w]);
    // It cannot be lost.
    const far = drawnAt(A, A, AT_FIT, aloneBy(IN_LINE, 9000, 9000, A, AT_FIT));
    expect(far.x).toBeLessThanOrEqual(A.x + A.w / 2);
  });
});

describe("the zoom's numbers", () => {
  const photo = { pixels: 4000 * 3000, fit: 0.15 };
  const draft = { pixels: 1200 * 900, fit: 0.5 };
  it("go by the finest picture, up to its 800%, or to what one that is huge allows", () => {
    expect(leadOf([draft, photo])).toBe(photo);
    expect(mostOf([draft, photo])).toBeCloseTo(8 / 0.15);
    expect(mostOf([draft, { ...photo, closest: 0.3 }])).toBeCloseTo(2);
    // An icon that Fit already shows at its largest goes no further.
    expect(mostOf([{ pixels: 1024, fit: 9 }])).toBe(1);
  });

  it("step through an open picture's stops, and end at Fit", () => {
    const most = mostOf([photo]);
    const seen: number[] = [];
    for (let z = 1; z < most; ) {
      z = stepFrom(z, 1, photo, most);
      seen.push(Math.round(z * photo.fit * 100));
    }
    expect(seen).toEqual([25, 33, 50, 67, 100, 150, 200, 300, 400, 600, 800]);
    expect(stepFrom(1.2, -1, photo, most)).toBe(1);
    expect(stepFrom(1, -1, photo, most)).toBe(1);
  });
});
