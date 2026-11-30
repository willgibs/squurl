import { describe, expect, it } from "vitest";
import { tagMatches, typedTagName } from "./SelectionBar.tsx";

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

describe("tagMatches", () => {
  const tag = (name: string) => ({ id: name, name }) as never;
  it("finds a tag by what the person sees, not by its raw characters", () => {
    const tags = [tag("mo​od"), tag("other")];
    expect(tagMatches(tags, "mood").map((t) => t.id)).toEqual(["mo​od"]);
    expect(tagMatches(tags, " MOOD ").length).toBe(1);
    expect(tagMatches(tags, "").length).toBe(2);
  });
});
