import { describe, expect, it } from "vitest";
import { tagMatches, typedTagName, typedTagTarget } from "./tagPicking.ts";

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
  const tag = (name: string) => ({ id: name, name });
  it("finds a tag by what the person sees, not by its raw characters", () => {
    const tags = [tag("mo\u200Bod"), tag("other")];
    expect(tagMatches(tags, "mood").map((t) => t.id)).toEqual(["mo\u200Bod"]);
    expect(tagMatches(tags, " MOOD ").length).toBe(1);
    expect(tagMatches(tags, "").length).toBe(2);
  });
  it("puts the nearest first: the name, its beginning, a word's, then any part", () => {
    const tags = ["cartoon", "street art", "art deco", "art"].map(tag);
    expect(tagMatches(tags, "art").map((t) => t.name)).toEqual([
      "art",
      "art deco",
      "street art",
      "cartoon",
    ]);
  });
});

describe("typedTagTarget", () => {
  const tag = (name: string) => ({ name });
  it("sends the tag a typed name looks like, so no second tag looks the same", () => {
    expect(typedTagTarget([tag("mo\u200bod")], " mood ")).toBe("mo\u200bod");
    expect(typedTagTarget([tag("mo\u200bod")], "MOOD")).toBe("mo\u200bod");
  });
  it("sends what was typed when the core already finds the tag by it, or none looks like it", () => {
    expect(typedTagTarget([tag("mood"), tag("mo\u200bod")], "Mood")).toBe("Mood");
    expect(typedTagTarget([tag("mo\u200bod")], "moody")).toBe("moody");
    expect(typedTagTarget([], "  ")).toBe("");
  });
});
