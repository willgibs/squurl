import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { runWords, siteAfterName, siteWords } from "./source.ts";

const base = { id: "itm_01", kind: "image", addedAt: "2026-07-11T09:00:00.000Z" } as Item;
const from = "https://www.example.com/type";

describe("the app a screenshot shows", () => {
  const shot = { ...base, fileName: "Screenshot 2026-07-11 at 9.00.00 AM.png" };

  it("stands where a site does, and is not said again after a name that is it", () => {
    expect(siteWords({ ...shot, sourceTitle: "Linear" })).toBe("Linear");
    expect(siteAfterName({ ...shot, sourceTitle: "Linear" })).toBe("");
    expect(siteAfterName({ ...shot, title: "Empty state", sourceTitle: "Linear" })).toBe("Linear");
    expect(siteWords(shot)).toBe("");
  });

  it("names a run of them", () => {
    expect(runWords(9, "Linear")).toBe("9 screenshots of Linear");
    expect(runWords(2, undefined)).toBe("2 screenshots");
  });
});

describe("siteAfterName", () => {
  it("is the site of a picture and of a link with a title", () => {
    expect(siteAfterName({ ...base, title: "Poster", sourceUrl: from })).toBe("example.com");
    expect(siteAfterName({ ...base, kind: "url", url: from, title: "Type" } as Item)).toBe(
      "example.com",
    );
    expect(siteAfterName({ ...base, sourceUrl: from })).toBe("example.com");
    expect(siteAfterName(base)).toBe("");
  });

  it("is not said again after a name that says it", () => {
    expect(siteAfterName({ ...base, kind: "url", url: from } as Item)).toBe("");
    for (const title of ["example.com", "Example.com", "Type | example.com", "Type (example.com)"])
      expect(siteAfterName({ ...base, title, sourceUrl: from })).toBe("");
    expect(siteAfterName({ ...base, title: "A book", sourceUrl: "A book" })).toBe("");
  });

  it("is said after a name that only has its letters in another word", () => {
    expect(
      siteAfterName({ ...base, title: "pinterest.com", sourceUrl: "https://t.co/a" } as Item),
    ).toBe("t.co");
  });
});
