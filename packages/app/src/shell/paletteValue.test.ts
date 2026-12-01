import { describe, expect, it } from "vitest";
import { paletteCaption, paletteValue } from "./paletteValue.ts";

describe("a palette color's value", () => {
  it("is six upper-case hex digits under the swatch and copies with its #", () => {
    expect(paletteCaption(0xf05a28)).toBe("F05A28");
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
