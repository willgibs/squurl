import { expect, test } from "vitest";
import { snapToArtPixel } from "./index.ts";

test("snaps to whole art pixels", () => {
  expect(snapToArtPixel(5)).toBe(6);
  expect(snapToArtPixel(4)).toBe(4);
});
