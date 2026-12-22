import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { paletteValue, shownPalette, stripShares } from "./paletteValue.ts";

// An item as far as the Palette reads it; anything the core might send, contract or not.
const item = (analysis: unknown, palette: unknown) => ({ analysis, palette }) as unknown as Item;
const colors = (i: Item) => shownPalette(i)?.map((e) => e.color) ?? null;

describe("a palette color's value", () => {
  it("is six upper-case hex digits after a #", () => {
    expect(paletteValue(0xf05a28)).toBe("#F05A28");
  });

  it("keeps its leading zeros", () => {
    expect(paletteValue(0)).toBe("#000000");
    expect(paletteValue(0x00000f)).toBe("#00000F");
    expect(paletteValue(0x0a0b0c)).toBe("#0A0B0C");
  });

  it("is white at the top of the range and never longer than six digits", () => {
    expect(paletteValue(0xffffff)).toBe("#FFFFFF");
    expect(paletteValue(0x1ffffff)).toBe("#FFFFFF");
    expect(paletteValue(-1)).toBe("#FFFFFF");
  });
});

describe("the strip", () => {
  const of = (...shares: number[]) => shares.map((share) => ({ color: 0, share }));
  const sum = (parts: number[]) => parts.reduce((a, b) => a + b, 0);

  it("gives each color its true share, whatever the shares add up to", () => {
    expect(stripShares(of(0.6, 0.4))).toEqual([0.6, 0.4]);
    expect(stripShares(of(300, 200)).map((s) => s.toFixed(3))).toEqual(["0.600", "0.400"]);
  });

  it("draws a sliver at 16 of 264 px, the others giving it that room in proportion", () => {
    const parts = stripShares(of(0.66, 0.33, 0.01));
    expect(parts[2]).toBeCloseTo(16 / 264, 6);
    expect((parts[0] as number) / (parts[1] as number)).toBeCloseTo(2, 6);
    expect(sum(parts)).toBeCloseTo(1, 6);
  });

  it("shares out evenly what has no shares, and takes a broken one as none", () => {
    expect(stripShares(of(0, 0))).toEqual([0.5, 0.5]);
    expect(sum(stripShares(of(1, Number.NaN, -3)))).toBeCloseTo(1, 6);
  });
});

describe("the Palette section", () => {
  const two = [
    { color: 0x2e3fa8, share: 0.6 },
    { color: 0xf05a28, share: 0.4 },
  ];

  it("shows the palette in its order once the picture is read", () => {
    expect(colors(item("done", two))).toEqual([0x2e3fa8, 0xf05a28]);
  });

  it("is absent while pending, after a failure, without a palette and with an empty one", () => {
    expect(shownPalette(item("pending", two))).toBeNull();
    expect(shownPalette(item("failed", two))).toBeNull();
    expect(shownPalette(item(undefined, two))).toBeNull();
    expect(shownPalette(item("done", undefined))).toBeNull();
    expect(shownPalette(item("done", []))).toBeNull();
  });

  it("leaves out a color that is not a 24-bit integer, so nothing reaches the style as text", () => {
    const bad = [
      "red",
      "url(https://example.com/x.png)",
      "#GGG",
      "x".repeat(5000),
      "expression(alert(1))",
      "#fff;} body{display:none",
      12.5,
      -1,
      0x1000000,
      Number.NaN,
      null,
      {},
    ];
    const palette = [...bad.map((color) => ({ color, share: 0.1 })), null, "F05A28", ...two];
    expect(colors(item("done", palette))).toEqual([0x2e3fa8, 0xf05a28]);
    expect(
      shownPalette(
        item(
          "done",
          bad.map((color) => ({ color, share: 0.1 })),
        ),
      ),
    ).toBeNull();
  });

  it("ignores the share, whatever it is", () => {
    const shares = [2, -1, Number.NaN, "half", undefined].map((share) => ({ color: 1, share }));
    expect(colors(item("done", shares))).toEqual([1, 1, 1, 1, 1]);
  });

  it("shows at most six colors, repeats included", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ color: i % 2, share: 0.01 }));
    expect(colors(item("done", many))).toEqual([0, 1, 0, 1, 0, 1]);
  });

  it("is absent when the palette is not a list", () => {
    for (const p of ["#F05A28", 7, { 0: { color: 1, share: 1 }, length: 1 }, null]) {
      expect(shownPalette(item("done", p))).toBeNull();
    }
  });
});
