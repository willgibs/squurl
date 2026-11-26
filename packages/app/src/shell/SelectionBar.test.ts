import { describe, expect, it } from "vitest";
import { typedTagName } from "./SelectionBar.tsx";

describe("typedTagName", () => {
  it("trims what was typed", () => {
    expect(typedTagName("  mood  ")).toBe("mood");
    expect(typedTagName(" \n ")).toBe("");
  });

  it("stays within the schema's 100 units without splitting a surrogate pair", () => {
    const name = typedTagName(`${"x".repeat(99)}😀tail`);
    expect(name).toBe("x".repeat(99));
    expect(name.length).toBeLessThanOrEqual(100);
    expect(typedTagName("😀".repeat(60))).toBe("😀".repeat(50));
  });
});
