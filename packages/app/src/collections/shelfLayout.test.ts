import type { Collection, CollectionID, ItemID, LayoutRow } from "@squurl/api/types";
import { describe, expect, it } from "vitest";
import {
  picturesBetween,
  placeShelves as place,
  placePictures,
  SHELF_LOW,
  type ShelfKind,
  shelfAt,
  shelfPage,
  shelvesBetween,
  shelvesInOrder,
} from "./shelfLayout.ts";

const row = (w: number, h: number): LayoutRow => ["i" as ItemID, w, h, null];
/** Shelves by a letter each: "o" its own, "i" inside another, "e" empty. */
const placeShelves = (kinds: string, size: "medium", viewportH: number) =>
  place(
    [...kinds].map((k): ShelfKind => ({ inside: k === "i", low: k === "e" })),
    size,
    viewportH,
  );

describe("placeShelves", () => {
  it("gives each shelf its place, a collection inside another a lower one", () => {
    const { places, height } = placeShelves("oioooooo", "medium", 700);
    expect(places.slice(0, 3)).toEqual([
      { y: 76, h: 152 },
      { y: 288, h: 104 },
      { y: 452, h: 152 },
    ]);
    expect(height).toBe(76 + 8 * 60 + 7 * 152 + 104);
  });

  it("lets a few shelves take the room there is, up to a fifth taller", () => {
    expect(placeShelves("ooi", "medium", 780).places.map((p) => p.h)).toEqual([184, 184, 126]);
    // No taller than fills the window: the page does not begin to scroll for it.
    const tight = placeShelves("ooi", "medium", 700);
    expect(tight.height).toBeLessThanOrEqual(701);
  });

  it("keeps an empty collection low, also where the others grow", () => {
    const { places, height } = placeShelves("oeo", "medium", 780);
    expect(places.map((p) => p.h)).toEqual([184, SHELF_LOW, 184]);
    expect(places[2]?.y).toBe(76 + 30 + 184 + 30 + 30 + SHELF_LOW + 30);
    expect(height).toBeLessThanOrEqual(780);
  });

  it("finds the shelves in view and the one a dragged shelf has reached", () => {
    const { places } = placeShelves("o".repeat(200), "medium", 800);
    expect(shelvesBetween(places, 0, 800)).toEqual([0, 4]);
    expect(shelvesBetween(places, 10_000, 10_800)).toEqual([46, 51]);
    expect(shelfAt(places, -50)).toBe(0);
    expect(shelfAt(places, 76 + 100)).toBe(0);
    expect(shelfAt(places, 76 + 110)).toBe(1);
    expect(shelfAt(places, 1e9)).toBe(199);
  });
});

describe("placePictures", () => {
  it("keeps a picture whole, and an absurd one readable", () => {
    const { pictures, width } = placePictures(
      [row(300, 400), row(400, 300), row(100, 5000), row(9000, 100), row(0, 0)],
      150,
      0,
    );
    expect(pictures.map((p) => p.w)).toEqual([113, 200, 45, 540, 200]);
    expect(pictures[1]?.x).toBe(16 + 113 + 8);
    expect(width).toBe(16 + 1098 + 4 * 8 + 16);
  });

  it("ends a long collection's shelf with the rest", () => {
    const { more, width } = placePictures([row(1, 1)], 152, 4940);
    expect(more).toEqual({ x: 176, w: 114 });
    expect(width).toBe(176 + 114 + 16);
  });
});

describe("a shelf's pages", () => {
  const { pictures, width } = placePictures(Array(20).fill(row(1, 1)), 100, 0);
  it("brings the first cut picture to the front, and passes none on the way back", () => {
    const view = 500;
    let left = 0;
    const seen = new Set<number>();
    const look = () => {
      const [from, to] = picturesBetween(pictures, left, left + view);
      for (let i = from; i < to; i++) {
        const p = pictures[i];
        if (p && p.x >= left && p.x + p.w <= left + view) seen.add(i);
      }
    };
    look();
    while (left < width - view) {
      left = shelfPage(pictures, width, left, view, 1);
      look();
    }
    expect(seen.size).toBe(20);
    seen.clear();
    look();
    while (left > 0) {
      left = shelfPage(pictures, width, left, view, -1);
      look();
    }
    expect(seen.size).toBe(20);
  });
});

describe("shelvesInOrder", () => {
  const c = (id: string, position: number, updatedAt: string, parentId?: string): Collection =>
    ({ id, name: id, position, updatedAt, ...(parentId ? { parentId } : {}) }) as Collection;
  const list = [
    c("Posters", 1, "2026-01-03"),
    c("Pattern", 2, "2026-01-01"),
    c("Tilework", 1, "2026-01-09", "Pattern"),
    c("Brocade", 2, "2026-01-02", "Pattern"),
    c("Dress", 3, "2026-01-05"),
    c("Lost", 4, "2026-01-04", "gone"),
  ];
  const names = (sort: "custom" | "updated" | "name") =>
    shelvesInOrder(list, sort).map((x) => x.id as CollectionID as string);
  it("keeps a family together in every order", () => {
    expect(names("custom")).toEqual(["Posters", "Pattern", "Tilework", "Brocade", "Dress", "Lost"]);
    expect(names("name")).toEqual(["Dress", "Lost", "Pattern", "Brocade", "Tilework", "Posters"]);
    // Pattern leads: something in the family changed last.
    expect(names("updated")).toEqual([
      "Pattern",
      "Tilework",
      "Brocade",
      "Dress",
      "Lost",
      "Posters",
    ]);
  });
});
