import type { CollectionsFileFactsResult } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  foundWords,
  goesAlong,
  isLarge,
  noFileWords,
  placesStay,
  sizeWords,
  staysWords,
} from "./fileWords.ts";

const facts = (
  more: Partial<CollectionsFileFactsResult["leftOut"]> = {},
  byteSize = 4_800_000,
): CollectionsFileFactsResult => ({
  items: 30,
  byteSize,
  notes: 0,
  descriptions: 0,
  details: 0,
  places: 0,
  leftOut: { hidden: 0, missing: 0, otherKinds: 0, places: 0, ...more },
});
const made = (places: number, unchecked: number) => ({
  items: 3,
  byteSize: 1,
  leftOut: { hidden: 2, missing: 0, otherKinds: 0, places },
  unchecked,
});

describe("before the file is made", () => {
  it("counts what is chosen", () => {
    expect(sizeWords(facts({ places: 2 }), false)).toBe("30 items, 4.8 MB");
    expect(sizeWords(facts({ places: 2 }), true)).toBe("32 items, 4.8 MB");
  });

  it("says what stays, and what mail would not take", () => {
    expect(staysWords(facts())).toBeNull();
    expect(staysWords(facts({ hidden: 1 }))).toBe("1 hidden item stays here.");
    expect(staysWords(facts({ hidden: 2, missing: 1 }))).toBe(
      "2 hidden items and 1 item without its file stay here.",
    );
    expect(staysWords(facts({ hidden: 1, missing: 2, otherKinds: 1 }))).toBe(
      "1 hidden item, 2 items without their files, and 1 file of another kind stay here.",
    );
    expect(isLarge(facts())).toBe(false);
    expect(isLarge(facts({}, 48_000_000))).toBe(true);
  });

  it("says what is written in the pictures, and what becomes of their places", () => {
    expect(goesAlong(false)).toBe(
      "Titles, tags and sources go along. Pictures keep what is written in them, such as the day, the camera and the author. Places are taken out.",
    );
    expect(goesAlong(true)).toMatch(/the camera, the author and the place\.$/);
    expect(placesStay(facts().leftOut)).toBeNull();
    expect(placesStay(facts({ places: 1 }).leftOut)).toBe(
      "1 picture stays out, as its place cannot be taken out",
    );
  });
});

describe("once it is made", () => {
  it("says only what the panel could not", () => {
    expect(foundWords(undefined)).toEqual([]);
    expect(foundWords(made(0, 0))).toEqual([]);
    expect(foundWords(made(1, 2))).toEqual([
      "1 picture stayed out, as its place cannot be taken out. Include places to send it.",
      "2 videos could not be checked for a place.",
    ]);
  });

  it("has a sentence for every reason there is none", () => {
    const reasons = [
      "no_room",
      "too_large",
      "too_many_items",
      "nothing_to_save",
      "not_writable",
      "inside_library",
      "exists",
    ];
    const words = reasons.map(noFileWords);
    expect(new Set([...words, noFileWords("new one")]).size).toBe(8);
    for (const sentence of words) expect(sentence).not.toMatch(/_/);
  });
});
