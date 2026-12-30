import { describe, expect, it } from "vitest";
import { matchByName } from "./names.ts";

describe("matchByName", () => {
  const names = ["Interfaces", "Posters", "Type posters", "Compost", "Packaging"];
  const by = (t: string, max = 10) => matchByName(names, t, (n) => [n], max);

  it("ranks a leading match, then a word start, then anywhere", () => {
    expect(by("post")).toEqual(["Posters", "Type posters", "Compost"]);
  });
  it("puts the name itself first, and counts any word of a name", () => {
    expect(matchByName(["Posters", "Post war", "Post"], "post", (n) => [n])).toEqual([
      "Post",
      "Posters",
      "Post war",
    ]);
    expect(matchByName(["Harts", "Smart art"], "art", (n) => [n])[0]).toBe("Smart art");
  });
  it("ignores case and accents, and caps the count", () => {
    expect(matchByName(["Café", "Cafeteria"], "CAFE", (n) => [n], 1)).toEqual(["Café"]);
    expect(by("a", 2)).toHaveLength(2);
  });
  it("matches nothing for blank text", () => {
    expect(by("  ")).toEqual([]);
  });
  it("matches any of an entry's names (keywords)", () => {
    const cmds = [{ label: "Undo", keys: ["revert"] }];
    expect(matchByName(cmds, "rev", (c) => [c.label, ...c.keys], 5)).toEqual(cmds);
  });
});
