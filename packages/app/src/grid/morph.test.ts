import { describe, expect, it } from "vitest";
import { FocusMorph, fitRect, type MorphHost } from "./morph.ts";

describe("fitRect", () => {
  it("never gives an empty rect, so the flight never scales by a division by zero", () => {
    for (const natural of [
      { w: 1, h: 1e12 },
      { w: 1e12, h: 1 },
      { w: Number.POSITIVE_INFINITY, h: 100 },
      { w: Number.NaN, h: 0 },
    ]) {
      const r = fitRect(natural, { w: 1200, h: 800 });
      expect(r.w).toBeGreaterThanOrEqual(1);
      expect(r.h).toBeGreaterThanOrEqual(1);
      expect(Object.values(r).every(Number.isFinite)).toBe(true);
    }
  });

  it("fits a square into the viewport", () => {
    expect(fitRect({ w: 1, h: 1 }, { w: 1200, h: 800 })).toEqual({ x: 240, y: 40, w: 720, h: 720 });
  });
});

/** Stand-ins for the layer's elements: styles, data and animations that finish at once. */
function layer() {
  const animate = () => ({ finished: Promise.resolve(), cancel: () => {} });
  const el = () => ({ style: {} as Record<string, string>, dataset: {} as DOMStringMap, animate });
  const image = { ...el(), src: "", onerror: null, getAttribute: () => null };
  return { root: el(), backdrop: el(), image } as unknown as {
    root: HTMLElement;
    backdrop: HTMLElement;
    image: HTMLImageElement;
  };
}

describe("FocusMorph.open", () => {
  it("opens without the flight when the card is not in the grid, so the view is never hidden", () => {
    const hidden: (string | null)[] = [];
    const host: MorphHost<string> = {
      sourceRect: () => null,
      naturalSize: () => ({ w: 400, h: 300 }),
      reveal: () => {},
      pin: () => () => {},
      setHidden: (id) => hidden.push(id),
    };
    const el = layer();
    const morph = new FocusMorph(host, el, { viewport: () => ({ w: 1200, h: 780 }) });
    morph.open("a", "full.webp");
    expect(morph.openId).toBe("a");
    expect(el.root.style.visibility).toBe("visible");
    expect(el.root.dataset.open).toBe("true");
    expect(el.image.src).toBe("full.webp");
    // No card was hidden for a flight that never began.
    expect(hidden).toEqual([]);
  });
});
