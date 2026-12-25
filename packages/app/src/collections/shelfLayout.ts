// Where everything on the Collections page stands, worked out from the collections and the items'
// sizes alone, so shelves out of sight need no elements and nothing is measured while scrolling.
import type { Collection, CollectionID, KeptSearch } from "@squurl/api/types";
import { coreOrder, isSearchShelf, type ShelfID, type Shelved, type ViewRow } from "@squurl/data";
import { naturalSize } from "../grid/layout.ts";
import type { CardSize, CollectionSort } from "../shell/views.ts";

/** The first shelf's name, clear of the toolbar; the name's line; the room under a shelf. */
export const SHELVES_TOP = 76;
export const SHELF_NAME = 30;
export const SHELF_GAP = 30;
/** Between two pictures. */
export const PICTURE_GAP = 8;
/** Before the first picture: the grid's gutter, so a shelf and its page start on one line. */
export const SHELF_INSET = 16;

/** A shelf's pictures by card size; a collection inside another stands lower. */
export const SHELF_HEIGHTS: Record<CardSize, { own: number; inside: number }> = {
  small: { own: 88, inside: 72 },
  medium: { own: 152, inside: 104 },
  large: { own: 232, inside: 160 },
};
/** A collection with nothing in it: a line of text and its padding, until something may be dropped. */
export const SHELF_LOW = 36;
/** Few collections take the room there is: up to this much taller. */
const FILL_MOST = 1.21;

export interface ShelfPlace {
  /** The name's top. */
  y: number;
  /** The pictures' height. */
  h: number;
}

export interface ShelvesLayout {
  places: ShelfPlace[];
  height: number;
}

/** What a shelf's height depends on besides the card size. */
export interface ShelfKind {
  /** It stands in another collection. */
  inside: boolean;
  /** It holds nothing, and nothing is on its way to it. */
  low: boolean;
}

/** One place for each shelf, top down. */
export function placeShelves(
  shelves: readonly ShelfKind[],
  size: CardSize,
  viewportH: number,
): ShelvesLayout {
  const own = (s: ShelfKind) => SHELF_HEIGHTS[size][s.inside ? "inside" : "own"];
  const full = shelves.filter((s) => !s.low);
  const pictures = full.reduce((sum, s) => sum + own(s), 0);
  const rest =
    SHELVES_TOP +
    shelves.length * (SHELF_NAME + SHELF_GAP) +
    (shelves.length - full.length) * SHELF_LOW;
  const fill = Math.max(1, Math.min(FILL_MOST, (viewportH - rest) / Math.max(1, pictures)));
  let y = SHELVES_TOP;
  const places = shelves.map((s) => {
    const place = { y, h: s.low ? SHELF_LOW : Math.round(own(s) * fill) };
    y += SHELF_NAME + place.h + SHELF_GAP;
    return place;
  });
  return { places, height: y };
}

/** The shelves that touch `top` to `bottom`, as a range `[from, to)`. */
export function shelvesBetween(
  places: readonly ShelfPlace[],
  top: number,
  bottom: number,
): [from: number, to: number] {
  let from = 0;
  while (from < places.length) {
    const p = places[from] as ShelfPlace;
    if (p.y + SHELF_NAME + p.h > top) break;
    from++;
  }
  let to = from;
  while (to < places.length && (places[to] as ShelfPlace).y < bottom) to++;
  return [from, to];
}

/** The kept searches as the page has them: in their own order, or as the collections are sorted. */
export function searchesInOrder(list: readonly KeptSearch[], sort: CollectionSort): KeptSearch[] {
  if (sort === "custom") return [...list];
  return [...list].sort((a, b) =>
    sort === "name" ? a.name.localeCompare(b.name) : a.updatedAt < b.updatedAt ? 1 : -1,
  );
}

/** A place that a dragged shelf can take. */
export interface ShelfSlot {
  /** Its name's top there. */
  y: number;
  /** Its index among the others, as `reorderPlan` takes it. */
  to: number;
}

/**
 * The places that `moving` can take in its own level of `list`, top down. They are worked out as a
 * drag begins, from the heights then and with the shelf taken out, and never from the order that is
 * drawn meanwhile: that one follows the last answer, so another shelf would lie under the pointer
 * than before, and the two would take turns at every step.
 */
export function shelfSlots(
  /** The collections, each followed by those in it, or the kept searches. */
  list: readonly Shelved[],
  places: ReadonlyMap<ShelfID, ShelfPlace>,
  moving: Shelved,
): ShelfSlot[] {
  const parentOf = (c: Shelved) => (isSearchShelf(c) ? null : (c.parentId ?? null));
  const level = parentOf(moving);
  const top = list.find((c) => parentOf(c) === level) ?? moving;
  let y = places.get(top.id)?.y ?? 0;
  const slots: ShelfSlot[] = [{ y, to: 0 }];
  for (const [i, c] of list.filter((x) => x.id !== moving.id).entries()) {
    const own = parentOf(c) === level;
    // What stands in one of the others is passed with it; what stands in this one goes along.
    if (!own && (level !== null || parentOf(c) === moving.id)) continue;
    y += SHELF_NAME + (places.get(c.id)?.h ?? 0) + SHELF_GAP;
    if (!own) slots.pop();
    slots.push({ y, to: i + 1 });
  }
  return slots;
}

/** The place nearest to a dragged shelf, whose name's top is at `y` in the page. */
export function nearestSlot(slots: readonly ShelfSlot[], y: number): number {
  let nearest = slots[0];
  for (const s of slots) if (nearest && Math.abs(s.y - y) < Math.abs(nearest.y - y)) nearest = s;
  return nearest?.to ?? 0;
}

export interface PicturePlace {
  x: number;
  w: number;
}

/**
 * A picture is whole at the shelf's height. Past these a sliver would say nothing and a banner
 * would be the whole shelf, so the first shows its top and the second its middle.
 */
const NARROWEST = 0.3;
const WIDEST = 3.6;

/**
 * Every picture's place on a shelf `h` high, and the shelf's whole width with its insets. A page
 * is as wide as its card is at that height (`pageWidth`).
 */
export function placePictures(
  rows: readonly ViewRow[],
  h: number,
  more: number,
  pageWidth?: (h: number, width: number, height: number) => number,
): { pictures: PicturePlace[]; more: PicturePlace | null; width: number } {
  let x = SHELF_INSET;
  const put = (w: number) => {
    const place = { x, w };
    x += w + PICTURE_GAP;
    return place;
  };
  const pictures = rows.map((r) => {
    if (r[5] && pageWidth) return put(pageWidth(h, r[1], r[2]));
    const n = naturalSize(r[1], r[2]);
    return put(Math.round(h * Math.min(WIDEST, Math.max(NARROWEST, n.w / n.h))));
  });
  const last = more > 0 ? put(Math.max(96, Math.round(h * 0.75))) : null;
  return { pictures, more: last, width: x - PICTURE_GAP + SHELF_INSET };
}

/** The pictures that touch `left` to `right`, as a range `[from, to)`. */
export function picturesBetween(
  pictures: readonly PicturePlace[],
  left: number,
  right: number,
): [from: number, to: number] {
  let from = 0;
  while (from < pictures.length) {
    const p = pictures[from] as PicturePlace;
    if (p.x + p.w > left) break;
    from++;
  }
  let to = from;
  while (to < pictures.length && (pictures[to] as PicturePlace).x < right) to++;
  return [from, to];
}

/**
 * Where the next (`dir` 1) or previous page of a shelf starts: the first picture cut by the edge
 * comes to the front, or the front one goes to the far edge, so no picture is passed unseen.
 */
export function shelfPage(
  pictures: readonly PicturePlace[],
  width: number,
  left: number,
  view: number,
  dir: 1 | -1,
): number {
  const most = Math.max(0, width - view);
  const clamp = (v: number) => Math.max(0, Math.min(most, v));
  if (dir === 1) {
    const cut = pictures.find((p) => p.x + p.w > left + view);
    const to = cut ? cut.x - SHELF_INSET : most;
    return clamp(to > left ? to : left + view);
  }
  const before = pictures.filter((p) => p.x < left + SHELF_INSET).at(-1);
  const end = before ? before.x + before.w : left;
  const first = pictures.find((p) => end - (p.x - SHELF_INSET) <= view);
  const to = first ? first.x - SHELF_INSET : 0;
  return clamp(to < left ? to : left - view);
}

/**
 * The shelves in the chosen order. A collection inside another always follows it: families move
 * whole, by their own name, or by the latest change in the family.
 */
export function shelvesInOrder(list: readonly Collection[], sort: CollectionSort): Collection[] {
  const own = coreOrder(list);
  if (sort === "custom") return own;
  const latest = new Map<CollectionID, string>();
  const top = (c: Collection) => (c.parentId && ids.has(c.parentId) ? c.parentId : c.id);
  const ids = new Set(own.map((c) => c.id));
  for (const c of own) {
    const at = latest.get(top(c));
    if (at === undefined || at < c.updatedAt) latest.set(top(c), c.updatedAt);
  }
  const byName = (a: Collection, b: Collection) => a.name.localeCompare(b.name);
  const newest = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  const heads = own.filter((c) => top(c) === c.id);
  heads.sort(
    sort === "name"
      ? byName
      : (a, b) => newest(latest.get(a.id) as string, latest.get(b.id) as string),
  );
  return heads.flatMap((head) => {
    const inside = own.filter((c) => c.id !== head.id && top(c) === head.id);
    inside.sort(sort === "name" ? byName : (a, b) => newest(a.updatedAt, b.updatedAt));
    return [head, ...inside];
  });
}
