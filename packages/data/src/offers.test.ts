import type { CollectionID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import { ALIKE_WITHIN } from "./alike.ts";
import { type FiledNear, LIKELY_MOST, OFFER, suggestByLook, suggestBySite } from "./offers.ts";

const [A, B, C, D] = ["col_a", "col_b", "col_c", "col_d"] as unknown as CollectionID[] as [
  CollectionID,
  CollectionID,
  CollectionID,
  CollectionID,
];
/** `[distance, ...collections]`, nearest first. */
const near = (...rows: [number, ...CollectionID[]][]): FiledNear[] =>
  rows.map(([distance, ...collectionIds]) => ({ distance, collectionIds }));

describe("a picture's offer", () => {
  it("is the collection the nearest agree on", () => {
    const filed = near([0.2, A], [0.22, A], [0.24, A], [0.25, A], [0.31, B], [0.33, C]);
    expect(suggestByLook(filed)).toEqual({ offer: A, likely: [A, B, C] });
  });

  it("is none when they do not, and the list starts with the likeliest", () => {
    const filed = near([0.24, B], [0.25, A], [0.26, A], [0.27, B], [0.27, C], [0.28, A]);
    expect(suggestByLook(filed)).toEqual({ offer: null, likely: [A, B, C] });
  });

  it("weighs a near one more than several farther ones", () => {
    // Two at 0.15 outweigh five at 0.3: each of those counts a twentieth.
    const filed = near([0.15, A], [0.16, A], ...Array(5).fill([0.3, B]));
    expect(suggestByLook(filed).offer).toBe(A);
  });

  it("needs two pictures of its own, however near the one is", () => {
    const filed = near([0.05, A], [0.3, B], [0.31, C], [0.32, B], [0.33, D]);
    expect(suggestByLook(filed)).toEqual({ offer: null, likely: [A, B, C] });
  });

  it("needs five filed pictures to compare with", () => {
    const four = near([0.2, A], [0.2, A], [0.2, A], [0.2, A]);
    expect(suggestByLook(four)).toEqual({ offer: null, likely: [A] });
    expect(suggestByLook([...four, ...near([0.2, A])]).offer).toBe(A);
  });

  it("looks at the nearest eight and no further", () => {
    const eight = near(...Array(OFFER.nearest).fill([0.3, A]));
    expect(suggestByLook([...eight, ...near(...Array(40).fill([0.3, B]))])).toEqual({
      offer: A,
      likely: [A],
    });
  });

  it("is none when a picture is in two collections that say the same", () => {
    expect(suggestByLook(near(...Array(6).fill([0.2, A, B])))).toEqual({
      offer: null,
      likely: [A, B],
    });
    // One of the six is only in A: that settles it.
    const filed = near(...Array(5).fill([0.2, A, B]), [0.2, A]);
    expect(suggestByLook(filed).offer).toBe(A);
  });

  it("says nothing when nothing filed looks like it", () => {
    const far = near(...Array(8).fill([ALIKE_WITHIN + 0.01, A]));
    expect(suggestByLook(far)).toEqual({ offer: null, likely: [] });
    expect(suggestByLook([])).toEqual({ offer: null, likely: [] });
    // A collection whose nearest is that far is not where similar pictures are.
    const one = near([0.39, A], [0.4, A], [0.41, B], [0.42, B], [0.43, B], [0.44, B]);
    expect(suggestByLook(one).likely).toEqual([A]);
  });

  it("lists at most three", () => {
    const filed = near([0.2, A], [0.21, B], [0.22, C], [0.23, D], [0.24, A]);
    expect(suggestByLook(filed).likely).toHaveLength(LIKELY_MOST);
  });
});

describe("a link's offer", () => {
  it("is the collection that holds most of its site's links", () => {
    expect(suggestBySite([[A], [A], [B]])).toEqual({ offer: A, likely: [A, B] });
    expect(suggestBySite([[A], [A], [B], [B]])).toEqual({ offer: null, likely: [A, B] });
    expect(suggestBySite([[A], [A], [A], [B], [B]]).offer).toBeNull();
  });

  it("needs two links there", () => {
    expect(suggestBySite([[A]])).toEqual({ offer: null, likely: [A] });
    expect(suggestBySite([[A], [A]]).offer).toBe(A);
    expect(suggestBySite([])).toEqual({ offer: null, likely: [] });
  });
});
