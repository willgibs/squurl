import { afterEach, expect, it, vi } from "vitest";
import { shapesOf, UNKNOWN } from "./shapes.ts";

afterEach(() => vi.unstubAllGlobals());

it("never has the window draw an SVG to measure it", async () => {
  const drawn: string[] = [];
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 40;
      naturalHeight = 30;
      onload = () => {};
      set src(address: string) {
        drawn.push(address);
        queueMicrotask(() => this.onload());
      }
    },
  );
  const files = ["image/svg+xml", "image/svg+xml;charset=utf-8", "image/png"].map(
    (type) => new Blob(["<svg/>"], { type }),
  );
  const shapes = await shapesOf(files as never);
  expect(shapes).toEqual([UNKNOWN, UNKNOWN, { width: 40, height: 30 }]);
  expect(drawn).toHaveLength(1);
});
