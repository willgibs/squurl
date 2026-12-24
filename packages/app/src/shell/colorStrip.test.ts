import { type ShownColor, shownColor } from "@squurl/api/color-order";
import { describe, expect, it } from "vitest";
import {
  colorWord,
  handle,
  ribbon,
  ribbonImage,
  SAMPLES,
  type Sample,
  STEPS,
  sampled,
  stretches,
  wordAt,
} from "./colorStrip.ts";

const of = (color: number) => shownColor([{ color, share: 1000 }]) as ShownColor;
const [RED, BLUE, GRAY] = [of(0xb3202a), of(0x2348b0), of(0x8a8a8a)];
/** Cards 100 high one under another. */
const stack = (...shown: (ShownColor | null)[]): Sample[] =>
  shown.map((s, i) => ({ y: i * 100, h: 100, shown: s }));

describe("which saves are read", () => {
  it("is every one of a few, and an even spread of many, each once", () => {
    expect(sampled(3)).toEqual([0, 1, 2]);
    expect(sampled(0)).toEqual([]);
    for (const count of [SAMPLES + 1, 5000, 50_000]) {
      const rows = sampled(count);
      expect(new Set(rows).size).toBe(SAMPLES);
      expect(rows[0]).toBeLessThan(count / SAMPLES);
      expect(rows.at(-1)).toBeLessThan(count);
      expect(rows.at(-1)).toBeGreaterThanOrEqual(count - count / SAMPLES);
    }
  });
});

describe("the ribbon", () => {
  it("gives each color as much room as its cards have", () => {
    const colors = ribbon(stack(RED, RED, RED, BLUE), 400);
    const blue = colors.filter((c) => c && c.b < 0).length;
    expect(blue / STEPS).toBeCloseTo(0.25, 1);
    expect(colors[0]?.a).toBeCloseTo(RED.color.a, 6);
    expect(colors.at(-1)?.b).toBeCloseTo(BLUE.color.b, 6);
  });

  it("keeps a color that stands beside grays", () => {
    const line = [GRAY, GRAY, RED, GRAY].map((shown) => ({ y: 0, h: 100, shown }));
    const [mixed] = ribbon(line, 100);
    const plain = RED.color.a / 4;
    expect(mixed?.a).toBeGreaterThan(plain * 1.8);
  });

  it("has no color where the saves have none, and does not guess where none was read", () => {
    const colors = ribbon([...stack(RED, null), { y: 390, h: 10, shown: null }], 400);
    expect(colors[Math.floor(STEPS * 0.35)]).toBeNull();
    expect(colors[Math.floor(STEPS * 0.7)]).toBeUndefined();
    const image = ribbonImage(colors);
    expect(image).toMatch(/^linear-gradient\(to bottom, oklab/);
    // The red ends with an edge: it does not fade into what has no color.
    expect(image).toMatch(/oklab\([^)]+\) (\d+\.\d+%), transparent \1/);
    expect(ribbonImage(ribbon([], 400))).toBe("none");
  });
});

describe("the words", () => {
  it("are those a person says", () => {
    const word = (color: number) => colorWord(of(color));
    expect([0xf08cb0, 0xb3202a, 0xd06a28, 0xe0b020, 0x2f7d43].map(word)).toEqual([
      "Pink",
      "Red",
      "Orange",
      "Yellow",
      "Green",
    ]);
    expect([0x128c84, 0x2348b0, 0x7e3fa6, 0x5a4632, 0xf0e8d8].map(word)).toEqual([
      "Teal",
      "Blue",
      "Purple",
      "Brown",
      "Cream",
    ]);
    expect([0xfafafa, 0x8a8a8a, 0x141414].map(word)).toEqual(["White", "Gray", "Black"]);
    expect(colorWord(null)).toBe("No Color");
  });

  it("a color begins at its highest card, and comes once", () => {
    const samples = stack(RED, RED, BLUE, RED, null);
    expect(stretches(samples)).toEqual([
      { word: "Red", y: 0 },
      { word: "Blue", y: 200 },
      { word: "No Color", y: 400 },
    ]);
    expect(wordAt(samples, 210)).toBe("Blue");
    expect(wordAt(samples, 9999)).toBe("No Color");
    expect(wordAt([], 10)).toBe("");
  });
});

describe("the handle", () => {
  it("is as high as the view is of the page, never too small to take hold of", () => {
    expect(handle(700, 800, 1600, 28).height).toBe(350);
    expect(handle(700, 800, 3_000_000, 28).height).toBe(28);
  });

  it("goes from end to end, and the strip and the page lead to each other", () => {
    for (const page of [1000, 50_000, 3_000_000]) {
      const h = handle(700, 800, page, 28);
      // The window's middle, at the page's top and at its end: the handle touches the strip's.
      expect(h.toStrip(400)).toBeCloseTo(h.height / 2, 6);
      expect(h.toStrip(page - 400)).toBeCloseTo(700 - h.height / 2, 6);
      for (const y of [0, 5, 14, 350, 686, 699, 700])
        expect(h.toStrip(h.toPage(y))).toBeCloseTo(y, 6);
      // Pulled past an end, or dragged past one, it stays there.
      expect(h.toStrip(-60)).toBe(0);
      expect(h.toPage(9999)).toBe(page);
    }
  });

  it("gives a color of a long page its share, but for the ends", () => {
    const h = handle(700, 800, 3_000_000, 28);
    expect((h.toStrip(2_000_000) - h.toStrip(1_000_000)) / 700).toBeCloseTo(1 / 3, 1);
  });
});
