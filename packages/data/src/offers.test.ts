import type { CollectionID } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  ByLook,
  type FiledNear,
  LIKELY_MOST,
  OFFER,
  SIMILAR_WITHIN,
  suggestBySite,
} from "./offers.ts";

const [A, B, C, D] = ["col_a", "col_b", "col_c", "col_d"] as unknown as CollectionID[] as [
  CollectionID,
  CollectionID,
  CollectionID,
  CollectionID,
];
type Row = [number, ...CollectionID[]];
const near = ([distance, ...collectionIds]: Row): FiledNear => ({ distance, collectionIds });

/** How many of `rows` each collection holds; the others, up to `inUse`, hold something else. */
function sizesOf(rows: Row[], inUse: CollectionID[]) {
  const sizes = new Map(inUse.map((id) => [id, 3]));
  for (const id of inUse) {
    const held = rows.filter((row) => row.includes(id)).length;
    if (held > 0) sizes.set(id, held);
  }
  return sizes;
}
/** What is said of `rows`, nearest first; all of them go in, needed or not. */
function said(rows: Row[], inUse = [A, B, C, D]) {
  const look = new ByLook(sizesOf(rows, inUse));
  for (const row of rows) look.add(near(row));
  return look.suggestion;
}
/** The same, reading no farther than asked; and how many were read. */
function read(rows: Row[]) {
  const look = new ByLook(sizesOf(rows, [A, B, C, D]));
  let taken = 0;
  for (const row of rows) {
    if (row[0] > look.horizon) break;
    look.add(near(row));
    taken++;
  }
  return { ...look.suggestion, taken };
}

describe("a picture's offer", () => {
  it("is the collection that stands near, with every other a quarter farther", () => {
    // A stands at 0.21, B at 0.32: half as far again.
    const filed: Row[] = [
      [0.2, A],
      [0.22, A],
      [0.31, B],
      [0.33, B],
      [0.35, C],
    ];
    expect(said(filed)).toEqual({ offer: A, likely: [A, B, C] });
  });

  it("is none when another stands about as near, and the list starts with the nearest", () => {
    const filed: Row[] = [
      [0.2, A],
      [0.22, A],
      [0.23, B],
      [0.25, B],
      [0.35, C],
    ];
    expect(said(filed)).toEqual({ offer: null, likely: [A, B, C] });
  });

  it("does not go by how many there are", () => {
    const many = Array.from({ length: 30 }, (): Row => [0.3, B]);
    expect(said([[0.15, A], [0.16, A], ...many]).offer).toBe(A);
  });

  it("is none when the nearest is not near, however far the others are", () => {
    const far = OFFER.near + 0.01;
    expect(
      said([
        [far, A],
        [far, A],
        [0.9, B],
        [0.9, C],
      ]),
    ).toEqual({ offer: null, likely: [A] });
  });

  it("needs two pictures of its own; one alone still stands in the way of another", () => {
    expect(
      said([
        [0.05, A],
        [0.3, B],
        [0.31, C],
        [0.32, B],
      ]).offer,
    ).toBeNull();
    expect(
      said([
        [0.2, A],
        [0.2, B],
        [0.21, B],
        [0.5, C],
      ]).offer,
    ).toBeNull();
  });

  it("is none for a picture whose nearest are in two collections each", () => {
    const filed: Row[] = [
      [0.2, A, B],
      [0.21, A, B],
      [0.24, A],
      [0.25, A],
    ];
    expect(said(filed)).toEqual({ offer: null, likely: [A, B] });
  });

  it("is none with fewer than three collections in use", () => {
    const filed: Row[] = [
      [0.2, A],
      [0.2, A],
      [0.4, B],
      [0.4, B],
    ];
    expect(said(filed, [A, B]).offer).toBeNull();
    expect(said(filed, [A, B, C]).offer).toBe(A);
  });

  it("lists nothing when nothing filed looks like it, and at most three", () => {
    const past = SIMILAR_WITHIN + 0.01;
    expect(
      said([
        [past, A],
        [past, A],
      ]),
    ).toEqual({ offer: null, likely: [] });
    expect(said([])).toEqual({ offer: null, likely: [] });
    expect(
      said([
        [0.44, A],
        [past, B],
        [past, B],
      ]).likely,
    ).toEqual([A]);
    expect(
      said([
        [0.2, A],
        [0.21, B],
        [0.22, C],
        [0.23, D],
      ]).likely,
    ).toHaveLength(LIKELY_MOST);
  });
});

describe("how far it reads", () => {
  const rest = Array.from({ length: 50 }, (_, i): Row => [0.5 + i / 100, C]);

  it("stops where nothing farther can change the offer", () => {
    const filed: Row[] = Array.from({ length: 12 }, (_, i): Row => [0.2 + i / 100, A]);
    const { taken, offer } = read([...filed, ...rest]);
    expect(offer).toBe(A);
    // 0.256 is a quarter farther than 0.205; the list wants eight.
    expect(taken).toBe(8);
  });

  it("reads on for the second picture of a collection whose first is near", () => {
    // B's first is nearer than a quarter farther than A, its second makes it stand far enough.
    const filed: Row[] = [[0.2, A], [0.2, A], [0.22, B], ...Array(8).fill([0.23, A]), [0.27, C]];
    expect(read([...filed, [0.28, B], ...rest]).offer).toBe(A);
    expect(read([...filed, [0.275, B], ...rest]).offer).toBeNull();
    // It holds no second one: that it is there at all is enough.
    expect(read([...filed, ...rest]).offer).toBeNull();
  });

  it("says the same as reading everything", () => {
    // Every row of a small generator, so the case that breaks it can be found again.
    let seed = 7;
    const next = () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed / 2_147_483_647;
    };
    let offers = 0;
    for (let round = 0; round < 2000; round++) {
      const all = Array.from({ length: 40 }, (): Row => {
        const c = [A, B, C, D][Math.floor(next() ** 2 * 4)] as CollectionID;
        return [0.1 + 0.5 * next() ** (c === A ? 1.5 : 0.7), c];
      }).sort((a, b) => a[0] - b[0]);
      const whole = said(all).offer;
      expect(read(all).offer, `round ${round}`).toBe(whole);
      if (whole) offers++;
    }
    expect(offers).toBeGreaterThan(200);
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
