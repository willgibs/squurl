import type { Item } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { itemLabel } from "./labels.ts";

const base = {
  id: "itm_01",
  kind: "image",
  width: 10,
  height: 10,
  addedAt: "2026-03-04T12:00:00.000Z",
  updatedAt: "2026-03-04T12:00:00.000Z",
  viewCount: 0,
  rev: 1,
  tags: [],
  collectionIds: [],
} as unknown as Item;

describe("itemLabel", () => {
  it("prefers the title, then the source page, then the file name", () => {
    expect(itemLabel({ ...base, title: " Poster ", sourceTitle: "Page" })).toBe("Poster");
    expect(itemLabel({ ...base, sourceTitle: "Page", fileName: "a.png" })).toBe("Page");
    expect(itemLabel({ ...base, fileName: "moodboard.png" })).toBe("moodboard.png");
  });

  it("never names an item by a hash or an id", () => {
    const hashed = { ...base, fileName: "9f86d081884c7d659a2feaa0c55ad015.png" };
    expect(itemLabel(hashed)).not.toContain("9f86d");
    expect(itemLabel(hashed)).toMatch(/^Image, added /);
    expect(itemLabel({ ...base, fileName: "3f2504e0-4f89-11d3-9a0c-0305e82c3301" })).toMatch(
      /^Image, added /,
    );
    expect(itemLabel(base)).not.toContain("itm_01");
  });

  it("uses the first line of a note, shortened", () => {
    const note = { ...base, kind: "note" as const, note: `${"x".repeat(100)}\nsecond` };
    const label = itemLabel(note);
    expect(label).toHaveLength(80);
    expect(label.endsWith("…")).toBe(true);
    expect(itemLabel({ ...base, kind: "note", note: "Call back\nlater" })).toBe("Call back");
  });

  it("falls back to the kind and the day it was added", () => {
    expect(itemLabel({ ...base, kind: "video" })).toMatch(/^Video, added .*2026/);
    expect(itemLabel({ ...base, kind: "url", addedAt: "nonsense" } as Item)).toBe("Link");
  });
});
