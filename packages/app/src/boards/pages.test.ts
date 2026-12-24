import { expect, test } from "vitest";
import { partSeen } from "./pages.ts";

const round = (v: ReturnType<typeof partSeen>) => ({
  fit: v.fit,
  from: Object.values(v.from).map((n) => Math.round(n * 10) / 10),
});

test("a picture that fills its box is cut evenly, or from its top", () => {
  const room = { w: 100, h: 100 };
  const at = { x: 0, y: 0, ...room };
  const wide = { w: 400, h: 200 };
  const tall = { w: 200, h: 800 };
  expect(round(partSeen(wide, at, room, "cover", "50% 50%"))).toEqual({
    fit: "fill",
    from: [100, 0, 200, 200],
  });
  expect(round(partSeen(tall, at, room, "cover", "50% 50%")).from).toEqual([0, 300, 200, 200]);
  expect(round(partSeen(tall, at, room, "cover", "50% 0%")).from).toEqual([0, 0, 200, 200]);
});

test("of one a person cropped, only the part they left is taken", () => {
  // A quarter of the picture, from a tenth in: it lies in the place four times its size.
  const at = { x: -40, y: -80, w: 400, h: 400 };
  const from = partSeen({ w: 1000, h: 1000 }, at, { w: 100, h: 100 }, "cover", "50% 50%").from;
  expect(from).toEqual({ x: 100, y: 200, w: 250, h: 250 });
});

test("a logo is whole on its tile", () => {
  const at = { x: 0, y: 0, w: 300, h: 100 };
  expect(partSeen({ w: 50, h: 50 }, at, at, "contain", "50% 50%")).toEqual({
    fit: "contain",
    from: { x: 0, y: 0, w: 50, h: 50 },
  });
});

test("never more than there is", () => {
  const at = { x: -0.01, y: 0.02, w: 100.03, h: 99.9 };
  const { from } = partSeen({ w: 3, h: 3 }, at, { w: 100, h: 100 }, "cover", "50% 50%");
  expect(from.x).toBeGreaterThanOrEqual(0);
  expect(from.x + from.w).toBeLessThanOrEqual(3);
  expect(from.y + from.h).toBeLessThanOrEqual(3);
});
