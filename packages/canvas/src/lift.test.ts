import { describe, expect, it } from "vitest";
import type { PictureSubject } from "./lift.ts";
import { lifted, liftKey, outlineOn, putBack, ringsOf, roundedRing } from "./lift.ts";
import type { BoardNode, Box } from "./model.ts";
import { iid, thing } from "./testing/gen.ts";

const subject = (x: number, y: number, w: number, h: number): PictureSubject => ({
  at: { x: x + w / 2, y: y + h / 2 },
  crop: { x, y, w, h },
  outline: "M0 0L1000 0L1000 500Z",
});
const lamp = subject(0.1, 0.2, 0.25, 0.5);
const pear = subject(0.6, 0.5, 0.2, 0.2);
const near = (a: { [K in keyof Box]?: number | undefined } | undefined, b: Box) => {
  for (const k of ["x", "y", "w", "h"] as const) expect(a?.[k]).toBeCloseTo(b[k], 6);
};

describe("a thing taken out of its picture", () => {
  const whole = { x: 100, y: 50, w: 800, h: 600 };
  const n = thing("a", { ...whole, item: { itemId: iid("a") } });
  const after = (from: BoardNode, patch: ReturnType<typeof lifted>): BoardNode =>
    ({ ...from, ...patch, item: { ...from.item, ...patch.item } }) as BoardNode;

  it("stays where it is, and its box closes around what was taken", () => {
    const one = lifted(n, whole, [lamp]);
    near(one, { x: 180, y: 170, w: 200, h: 300 });
    expect(one.item).toEqual({ crop: lamp.crop, lift: { at: [lamp.at] } });
    near(lifted(n, whole, [lamp, pear]), { x: 180, y: 170, w: 560, h: 300 });
  });

  it("goes back to the picture as it was cropped, at the size it has now", () => {
    const crop = { x: 0, y: 0, w: 0.5, h: 1 };
    const half = thing("b", { x: 100, y: 50, w: 400, h: 600, item: { itemId: iid("a"), crop } });
    const out = after(half, lifted(half, whole, [lamp]));
    expect(out.item?.lift?.from).toEqual(crop);
    // Made twice as large, and moved.
    const large = { ...out, x: 0, y: 0, w: out.w * 2, h: out.h * 2 };
    const picture = { x: -160, y: -240, w: 1600, h: 1200 };
    const back = putBack(large, picture);
    near(back, { x: -160, y: -240, w: 800, h: 1200 });
    expect(back.item?.lift).toBeNull();
    const again = back.item?.crop;
    near(again ?? undefined, crop);
    // One that was whole is whole again.
    const plain = putBack(after(n, lifted(n, whole, [lamp])), whole);
    near(plain, whole);
    expect(plain.item?.crop ?? null).toBeNull();
  });

  it("is another picture for every choice of things, and for the part they were found in", () => {
    const from = { x: 0, y: 0, w: 0.5, h: 1 };
    const all = [{}, { at: [lamp.at] }, { at: [pear.at] }, { at: [lamp.at], from }, { from }];
    expect(new Set(all.map(liftKey)).size).toBe(all.length);
  });
});

it("an outline in thousandths lies over the picture, ring by ring", () => {
  const picture = { x: 10, y: 20, w: 200, h: 100 };
  const path = outlineOn("M0 0L1000 500ZM250 250L500 500Z", picture);
  expect(path).toBe("M10.00 20.00L210.00 70.00ZM60.00 45.00L110.00 70.00Z");
  expect(ringsOf(path)).toHaveLength(2);
});

it("a ring's corners are rounded, no further than half of a short side", () => {
  expect(roundedRing("M0 0L100 0L100 4Z", 10)).toBe(
    "M9.99 0.40Q0 0 10.00 0.00L90.00 0.00Q100 0 100.00 2.00L100.00 2.00Q100 4 90.01 3.60Z",
  );
  expect(roundedRing("M0 0L5 5Z", 10)).toBe("M0 0L5 5Z");
});
