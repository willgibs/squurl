import { afterEach, describe, expect, it, vi } from "vitest";
import { onScreenPixels, pageZoom, pointPixels, screenPixels, setPageZoom } from "./density.ts";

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
    const end = onScreenPixels(() => told(pageZoom()));
    setPageZoom(1.25);
    setPageZoom(1.25);
    end();
    setPageZoom(1.5);
    expect(told.mock.calls).toEqual([[1.25]]);
  });
});

describe("another screen", () => {
  it("is told each time, and to nobody who has gone", () => {
    const asked: { query: string; tell: Set<() => void> }[] = [];
    const to = (ratio: number) => {
      vi.stubGlobal("devicePixelRatio", ratio);
      for (const { tell } of [...asked]) for (const t of [...tell]) t();
    };
    vi.stubGlobal("devicePixelRatio", 1);
    vi.stubGlobal("matchMedia", (query: string) => {
      const tell = new Set<() => void>();
      asked.push({ query, tell });
      return {
        addEventListener: (_: string, t: () => void) => tell.add(t),
        removeEventListener: (_: string, t: () => void) => tell.delete(t),
      };
    });
    const told = vi.fn();
    const end = onScreenPixels(() => told(screenPixels()));
    to(2);
    to(1);
    end();
    to(2);
    expect(told.mock.calls).toEqual([[2], [1]]);
    expect(asked.map((a) => a.query)).toEqual([
      "(resolution: 1dppx)",
      "(resolution: 2dppx)",
      "(resolution: 1dppx)",
    ]);
  });
});
