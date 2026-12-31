import { describe, expect, it } from "vitest";
import type { Cut } from "./layout.ts";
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

describe("FocusMorph with a still opening (lane KC2)", () => {
  /** A layer whose animations are recorded by element, and a host whose card is in the grid. */
  function rig(cut?: Cut) {
    const el = layer();
    const anims: { on: string; frames: Keyframe[] }[] = [];
    for (const [on, node] of Object.entries(el)) {
      (node as unknown as { animate: unknown }).animate = (frames: Keyframe[]) => {
        anims.push({ on, frames });
        return { finished: new Promise(() => {}), cancel: () => {}, currentTime: 0 };
      };
    }
    const hidden: (string | null)[] = [];
    const host: MorphHost<string> = {
      sourceRect: () => ({ x: 10, y: 10, w: 100, h: 80, ...(cut && { cut }) }),
      naturalSize: () => ({ w: 800, h: 600 }),
      reveal: () => {},
      pin: () => () => {},
      setHidden: (id) => hidden.push(id),
    };
    const morph = new FocusMorph(host, el, { viewport: () => ({ w: 1200, h: 780 }) });
    const flew = () => anims.some((a) => a.on === "image" && "transform" in (a.frames[0] ?? {}));
    const faded = () => anims.some((a) => a.on === "image" && "opacity" in (a.frames[0] ?? {}));
    return { morph, anims, hidden, flew, faded };
  }

  it("flies a picture's card, hiding the card", () => {
    const r = rig();
    r.morph.open("a", "full.webp");
    expect(r.flew()).toBe(true);
    expect(r.hidden).toEqual(["a"]);
  });

  it("shows at first what the card shows of the picture, and all of it at the end", () => {
    const r = rig({ top: 0, right: 0, bottom: 0.4, left: 0 });
    r.morph.open("a", "full.webp");
    const flight = r.anims.find((a) => a.on === "image" && "transform" in (a.frames[0] ?? {}));
    // A side that is not cut stays clear of the picture, whose hairline is drawn outside it.
    expect(flight?.frames[0]?.clipPath).toBe("inset(-2px -2px 40% -2px)");
    expect(flight?.frames.at(-1)?.clipPath).toBe("inset(-2px -2px -2px -2px)");
  });

  it("cuts nothing on the way of a card that shows its whole picture", () => {
    const r = rig();
    r.morph.open("a", "full.webp");
    expect(r.anims.some((a) => a.frames.some((f) => "clipPath" in f))).toBe(false);
  });

  it("opens a page with the cross-fade, never hiding its card, and closes with a fade", () => {
    const r = rig();
    r.morph.open("a", "", undefined, true);
    expect(r.flew()).toBe(false);
    expect(r.faded()).toBe(true);
    expect(r.hidden.filter((h) => h !== null)).toEqual([]);
    r.anims.length = 0;
    r.morph.close();
    expect(r.flew()).toBe(false);
    expect(r.faded()).toBe(true);
    expect(r.hidden.filter((h) => h !== null)).toEqual([]);
  });

  it("steps to a page without hiding its card, and to a picture hiding its own", () => {
    const r = rig();
    r.morph.open("a", "full.webp");
    r.morph.go("b", "", undefined, true);
    expect(r.hidden.at(-1)).toBe(null);
    r.morph.go("c", "c.webp");
    expect(r.hidden.at(-1)).toBe("c");
  });

  it("goes from a page to the picture that save got since, and flies back to its card", () => {
    const r = rig();
    r.morph.open("a", "", undefined, true);
    r.morph.go("a", "a.webp");
    expect(r.hidden.at(-1)).toBe("a");
    r.anims.length = 0;
    r.morph.close();
    expect(r.flew()).toBe(true);
    // Asked for once more it is there already.
    const seen = r.hidden.length;
    r.morph.open("b", "b.webp");
    r.morph.go("b", "b.webp");
    expect(r.hidden.slice(seen).filter((h) => h === "b")).toHaveLength(1);
  });
});

describe("FocusMorph while the full picture loads", () => {
  /** An image as the morph uses one: its source, and the events it sends the host. */
  function rig(cached: readonly string[] = []) {
    const el = layer();
    const errors: string[] = [];
    let src = "";
    Object.defineProperty(el.image, "src", {
      get: () => src,
      set: (v: string) => {
        src = v;
      },
    });
    Object.assign(el.image, {
      getAttribute: () => src,
      dispatchEvent: (e: Event) => errors.push(`${e.type} ${el.image.onerror === null}`),
    });
    const loads: { src: string; done(): void; fail(naturalWidth?: number): void }[] = [];
    const newImage = () => {
      let settle = { done: () => {}, fail: () => {} };
      const image = {
        src: "",
        get complete() {
          return cached.includes(image.src);
        },
        naturalWidth: 0,
        decode: () => new Promise<void>((done, fail) => (settle = { done, fail })),
      };
      loads.push({
        get src() {
          return image.src;
        },
        done: () => settle.done(),
        fail: (naturalWidth = 0) => {
          image.naturalWidth = naturalWidth;
          settle.fail();
        },
      });
      if (cached.length > 0) image.naturalWidth = 1400;
      return image as unknown as HTMLImageElement;
    };
    const host: MorphHost<string> = {
      sourceRect: () => ({ x: 10, y: 10, w: 100, h: 80 }),
      naturalSize: () => ({ w: 800, h: 600 }),
      reveal: () => {},
      pin: () => () => {},
      setHidden: () => {},
    };
    const morph = new FocusMorph(host, el, { viewport: () => ({ w: 1200, h: 780 }), newImage });
    return { morph, el, loads, errors, shown: () => src };
  }
  const turn = () => new Promise((r) => setTimeout(r));

  it("shows the card's own picture at once, then the full one", async () => {
    const r = rig();
    r.morph.open("a", "a-full.webp", "a-card.webp");
    expect(r.shown()).toBe("a-card.webp");
    r.loads[0]?.done();
    await turn();
    expect(r.shown()).toBe("a-full.webp");
  });

  it("never shows one item under another's picture, however late the first arrives", async () => {
    const r = rig();
    r.morph.open("a", "a-full.webp", "a-card.webp");
    r.morph.go("b", "b-full.webp", "b-card.webp");
    expect(r.shown()).toBe("b-card.webp");
    r.loads[0]?.done();
    await turn();
    expect(r.shown()).toBe("b-card.webp");
    r.loads[1]?.done();
    await turn();
    expect(r.shown()).toBe("b-full.webp");
  });

  it("shows a picture loaded before without its stand-in", () => {
    const r = rig(["a-full.webp"]);
    r.morph.open("a", "a-full.webp", "a-card.webp");
    expect(r.shown()).toBe("a-full.webp");
  });

  it("keeps the card's picture when the full one fails, and the host hears of it once", async () => {
    const r = rig();
    r.morph.open("a", "a-full.webp", "a-card.webp");
    // Until then a failed stand-in is not the picture failing: the handler says one is on its way.
    expect(r.el.image.onerror).not.toBeNull();
    r.loads[0]?.fail();
    await turn();
    expect(r.shown()).toBe("a-card.webp");
    expect(r.errors).toEqual(["error true"]);
  });

  it("shows a picture that loaded but would not decode ahead", async () => {
    const r = rig();
    r.morph.open("a", "a-full.webp", "a-card.webp");
    r.loads[0]?.fail(9000);
    await turn();
    expect(r.shown()).toBe("a-full.webp");
    expect(r.errors).toEqual([]);
  });
});
