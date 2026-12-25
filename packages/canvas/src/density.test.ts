import { afterEach, describe, expect, it, vi } from "vitest";
import { onPageZoom, pageZoom, pointPixels, screenPixels, setPageZoom } from "./density.ts";

afterEach(() => {
  setPageZoom(1);
  vi.unstubAllGlobals();
});

describe("the screen's pixels", () => {
  it("are the same whether the pixel ratio has the page zoom in it or not", () => {
    for (const screen of [1, 2])
      for (const zoom of [1, 1.1, 1.25, 1.5]) {
        setPageZoom(zoom);
        for (const ratio of [screen, screen * zoom]) {
          vi.stubGlobal("devicePixelRatio", ratio);
          expect(screenPixels(), `${ratio} at ${zoom}`).toBeCloseTo(screen * zoom);
          expect(pointPixels(), `${ratio} at ${zoom}`).toBeCloseTo(screen);
        }
      }
  });

  it("are the pixel ratio where nobody draws the page larger, whatever a browser's own zoom", () => {
    for (const ratio of [1, 1.5, 2, 3]) {
      vi.stubGlobal("devicePixelRatio", ratio);
      expect(screenPixels()).toBe(ratio);
    }
  });
});

describe("another zoom", () => {
  it("is told once, and to nobody who has gone", () => {
    const told = vi.fn();
    const end = onPageZoom(() => told(pageZoom()));
    setPageZoom(1.25);
    setPageZoom(1.25);
    end();
    setPageZoom(1.5);
    expect(told.mock.calls).toEqual([[1.25]]);
  });
});
