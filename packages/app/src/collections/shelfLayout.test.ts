import type { Collection, CollectionID, ItemID, LayoutRow } from "@squurl/api/types";
import { applyReorder, reorderPlan, type ShelfID } from "@squurl/data";
import { describe, expect, it } from "vitest";
import {
  nearestSlot,
  picturesBetween,
  placeShelves as place,
  placePictures,
  SHELF_LOW,
  type ShelfKind,
  type ShelfPlace,
  shelfPage,
  shelfSlots,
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

  it("finds the shelves in view", () => {
    const { places } = placeShelves("o".repeat(200), "medium", 800);
    expect(shelvesBetween(places, 0, 800)).toEqual([0, 4]);
    expect(shelvesBetween(places, 10_000, 10_800)).toEqual([46, 51]);
  });
});

describe("a dragged shelf", () => {
  const collection = (id: string, position: number, parentId?: string) =>
    ({ id, name: id, position, ...(parentId ? { parentId } : {}) }) as unknown as Collection;
  // Two of them hold others, as a person has them.
  const list = [
    collection("a", 1),
    collection("a1", 1, "a"),
    collection("b", 2),
    collection("c", 3),
    collection("c1", 1, "c"),
    collection("c2", 2, "c"),
    collection("d", 4),
  ];
  /** Drags `id` to `to` in single pixels; the page draws the answer to every `late`th step. */
  const drag = (id: string, to: number, late = 1, empty: readonly string[] = []) => {
    const lay = (shown: readonly Collection[]) =>
      place(
        shown.map((c) => ({ inside: !!c.parentId, low: empty.includes(c.id) })),
        "medium",
        900,
      ).places;
    const moving = list.find((c) => c.id === id) as Collection;
    const first = lay(list);
    const heights = new Map(list.map((c, i) => [c.id as ShelfID, first[i] as ShelfPlace]));
    const slots = shelfSlots(list, heights, moving);
    const from = first[list.indexOf(moving)]?.y ?? 0;
    const orders: string[] = [];
    for (let i = 0; i <= Math.abs(to - from); i += late) {
      const plan = reorderPlan(
        list,
        moving.id,
        nearestSlot(slots, from + Math.sign(to - from) * i),
      );
      const order = (plan ? applyReorder(list, plan) : list).map((c) => c.id).join(" ");
      if (order !== orders.at(-1)) orders.push(order);
    }
    return orders;
  };

  it("passes the next one once, and what stands in either goes along", () => {
    expect(drag("a", 800)).toEqual(["a a1 b c c1 c2 d", "b a a1 c c1 c2 d", "b c c1 c2 a a1 d"]);
    expect(drag("d", -50)).toEqual([
      "a a1 b c c1 c2 d",
      "a a1 b d c c1 c2",
      "a a1 d b c c1 c2",
      "d a a1 b c c1 c2",
    ]);
  });

  it("stays among those it stands with", () => {
    expect(drag("c1", 1e4)).toEqual(["a a1 b c c1 c2 d", "a a1 b c c2 c1 d"]);
    expect(drag("c2", 0)).toEqual(["a a1 b c c1 c2 d", "a a1 b c c2 c1 d"]);
    expect(drag("a1", 1e4)).toEqual(["a a1 b c c1 c2 d"]);
  });

  it("never goes back on its way, however late the page is and whichever are empty", () => {
    for (const empty of [[], ["a"], ["b"], ["d", "c1"], ["a", "a1", "b", "d"]])
      for (const c of list)
        for (const to of [-100, 300, 700, 1200, 1700])
          for (const late of [1, 3, 17]) {
            const orders = drag(c.id, to, late, empty);
            expect(new Set(orders).size, `${c.id} to ${to}`).toBe(orders.length);
          }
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
