import { describe, expect, it } from "vitest";
import { TEXT_SIZES } from "../host.ts";
import { textSizeCommands } from "../palette/builtins.ts";
import { textSizeBeside, textSizesFor } from "./textSizes.ts";

const screen = (availWidth: number, availHeight: number) => ({ availWidth, availHeight });

describe("the text sizes", () => {
  it("offers what the screen has room for, and always the one that is chosen", () => {
    expect(textSizesFor(screen(1440, 815), 100)).toEqual([...TEXT_SIZES]);
    // A small display set to larger text itself, less its menu bar and Dock.
    expect(textSizesFor(screen(1024, 556), 100)).toEqual([...TEXT_SIZES]);
    expect(textSizesFor(screen(900, 700), 100)).toEqual([100, 110, 125]);
    // Wide enough, but not tall enough.
    expect(textSizesFor(screen(2000, 500), 100)).toEqual([100, 110, 125]);
    // Chosen on a larger screen: it stays, and there is a way back.
    expect(textSizesFor(screen(900, 420), 150)).toEqual([100, 110, 150]);
    expect(textSizesFor(screen(600, 400), 100)).toEqual([100]);
  });

  it("goes from step to step, and no further than the ends", () => {
    expect(textSizeBeside(TEXT_SIZES, 100, 1)).toBe(110);
    expect(textSizeBeside(TEXT_SIZES, 150, 1)).toBeUndefined();
    expect(textSizeBeside(TEXT_SIZES, 150, -1)).toBe(125);
    expect(textSizeBeside(TEXT_SIZES, 100, -1)).toBeUndefined();
  });

  it("has a command each way, there while it can go on", () => {
    let now: (typeof TEXT_SIZES)[number] = 100;
    const [larger, smaller] = textSizeCommands(
      () => now,
      () => TEXT_SIZES,
      (next) => {
        now = next;
      },
    );
    expect([larger?.id, smaller?.id]).toEqual(["text.larger", "text.smaller"]);
    expect([larger?.available?.(), smaller?.available?.()]).toEqual([true, false]);
    for (const want of [110, 125, 150]) {
      larger?.run();
      expect(now).toBe(want);
    }
    expect([larger?.available?.(), smaller?.available?.()]).toEqual([false, true]);
    larger?.run();
    expect(now).toBe(150);
    smaller?.run();
    expect(now).toBe(125);
  });
});
