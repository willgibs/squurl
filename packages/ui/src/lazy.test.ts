import { describe, expect, it, vi } from "vitest";
import { bring, lazyPart } from "./lazy.ts";

describe("bringing a part to a component that was drawn without it", () => {
  it("draws again when the part came between the drawing and the effect", async () => {
    const part = lazyPart(async () => "the page");
    const drawn = part.ready() !== null;
    await part.load();
    const draw = vi.fn();
    bring(part, drawn, draw);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("does not draw again what was drawn with it", async () => {
    const part = lazyPart(async () => "the page");
    await part.load();
    const draw = vi.fn();
    bring(part, part.ready() !== null, draw);
    expect(draw).not.toHaveBeenCalled();
  });

  it("draws when its own fetch comes in, and not once it is stopped", async () => {
    const part = lazyPart(async () => "the page");
    const [seen, left] = [vi.fn(), vi.fn()];
    bring(part, false, seen);
    bring(part, false, left)?.();
    await part.load();
    expect(seen).toHaveBeenCalledTimes(1);
    expect(left).not.toHaveBeenCalled();
  });

  it("asks again for a part that could not be fetched, and says so meanwhile", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => "the page").mockRejectedValueOnce(new Error("offline"));
      const part = lazyPart(fetch);
      const draw = vi.fn();
      bring(part, false, draw);
      await vi.advanceTimersByTimeAsync(0);
      expect([draw.mock.calls.length, part.failed()]).toEqual([1, true]);
      await vi.advanceTimersByTimeAsync(1000);
      expect([draw.mock.calls.length, part.ready()]).toEqual([2, "the page"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
