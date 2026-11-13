import { expect, test } from "vitest";
import { clampZoom, MAX_ZOOM, MIN_ZOOM } from "./index.ts";

test("clamps zoom", () => {
  expect(clampZoom(100)).toBe(MAX_ZOOM);
  expect(clampZoom(0)).toBe(MIN_ZOOM);
  expect(clampZoom(1)).toBe(1);
});
