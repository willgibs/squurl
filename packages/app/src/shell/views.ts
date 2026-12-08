// The rail's rows as Core API queries, and the words the library's views say about them.
import type { CollectionID, ItemFilter, ItemKind, ItemSort, TagID } from "@squurl/api/types";
import type { ViewQuery } from "@squurl/data";

export type FixedView = "all" | "inbox" | "unsorted" | "rediscover" | "hidden" | "trash";
/** `tag:` is the library narrowed to one tag (opened from the command palette). */
export type ViewId = FixedView | `collection:${CollectionID}` | `tag:${TagID}`;
export type Mode = "library" | "collections" | "boards";
/** The card sizes the View menu and the command palette offer. */
export const CARD_SIZES = ["small", "medium", "large"] as const;
export type CardSize = (typeof CARD_SIZES)[number];

/** The views at the top of the rail (board R11-2, option A). */
export const FIXED_VIEWS: { id: FixedView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "inbox", label: "Inbox" },
  { id: "unsorted", label: "Unsorted" },
  { id: "rediscover", label: "Rediscover" },
];
/** The two bins, pinned to the rail's foot however long the list above them grows. */
export const FOOT_VIEWS: { id: FixedView; label: string }[] = [
  { id: "hidden", label: "Hidden" },
  { id: "trash", label: "Trash" },
];

/** The View menu's orders: the contract's `ItemSort`, one choice for the whole window. */
export const ORDERS = ["newest", "oldest", "most_viewed"] as const satisfies readonly ItemSort[];
export const ORDER_LABELS: Record<ItemSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  most_viewed: "Most viewed",
};

/** The View menu's kinds, in its order: the menu's label and the word a sentence uses. */
export const KINDS: readonly { id: ItemKind; label: string; word: string }[] = [
  { id: "image", label: "Images", word: "images" },
  { id: "gif", label: "GIFs", word: "GIFs" },
  { id: "video", label: "Videos", word: "videos" },
  { id: "url", label: "Links", word: "links" },
  { id: "post", label: "Posts", word: "posts" },
  { id: "note", label: "Notes", word: "notes" },
  { id: "file", label: "Files", word: "files" },
];
const kind = (id: ItemKind) => KINDS.find((k) => k.id === id) ?? { id, label: id, word: id };

export const collectionView = (id: CollectionID): ViewId => `collection:${id}`;

export function collectionOf(view: ViewId): CollectionID | null {
  return view.startsWith("collection:") ? (view.slice(11) as CollectionID) : null;
}

export const tagView = (id: TagID): ViewId => `tag:${id}`;

export function tagOf(view: ViewId): TagID | null {
  return view.startsWith("tag:") ? (view.slice(4) as TagID) : null;
}

/**
 * The query behind a view, with the window's order and kinds (one choice for every view of the
 * library). Inbox and Unsorted are both the library items in no collection (`unsorted`).
 * DERIVED: Rediscover is the library oldest first, until the core has a resurfacing query, so the
 * window's order does not apply there.
 */
export function queryFor(
  view: ViewId,
  text: string,
  order: ItemSort = "newest",
  kinds: readonly ItemKind[] = [],
  /** The search's conditions (round 11, board 3): every one must hold. */
  conditions: ItemFilter = {},
): ViewQuery {
  const filter: ItemFilter = { ...conditions };
  let sort: ItemSort = order;
  const collection = collectionOf(view);
  const tag = tagOf(view);
  // With chips the view's collection or tag joins their ids, never the single form beside them.
  const join = <T>(ids: readonly T[], id: T) => (ids.includes(id) ? [...ids] : [...ids, id]);
  if (collection && filter.collectionIds) {
    filter.collectionIds = join(filter.collectionIds, collection);
  } else if (collection) filter.collectionId = collection;
  else if (tag && filter.tagIds) filter.tagIds = join(filter.tagIds, tag);
  else if (tag) filter.tagId = tag;
  else if (view === "inbox" || view === "unsorted") filter.scope = "unsorted";
  else if (view === "hidden") filter.scope = "hidden";
  else if (view === "trash") filter.scope = "trash";
  else if (view === "rediscover") sort = "oldest";
  if (kinds.length > 0) filter.kinds = [...kinds];
  const t = text.trim();
  if (t) filter.text = t.slice(0, 500);
  return { filter, sort };
}

/** The line under the toolbar that says what a view holds, or null. */
export function viewLine(view: ViewId): string | null {
  return view === "unsorted" ? "Saves that are in no collection yet." : null;
}

/**
 * A view as a sentence names it: its name as the rail shows it, with "the" before Inbox, Trash
 * and the library. A tag view shows All in the rail, so it is the library.
 */
export function placeName(view: ViewId, collectionName: string): string {
  if (collectionOf(view)) return collectionName;
  if (tagOf(view) || view === "all") return "the library";
  if (view === "inbox") return "the Inbox";
  if (view === "trash") return "the Trash";
  return [...FIXED_VIEWS, ...FOOT_VIEWS].find((v) => v.id === view)?.label ?? "the library";
}

/** The kinds as the search capsule's chip lists them, in the order they were chosen. */
export function kindsChip(kinds: readonly ItemKind[]): string {
  return kinds.map((k) => kind(k).label).join(", ");
}

/** "No videos in Typography"; several kinds in lower case joined with "or". */
export function noKindsTitle(kinds: readonly ItemKind[], place: string): string {
  const words = kinds.map((k) => kind(k).word);
  const last = words.pop() ?? "";
  const list =
    words.length === 0 ? last : `${words.join(", ")}${words.length > 1 ? "," : ""} or ${last}`;
  return `No ${list} in ${place}`;
}

/** A card's hover caption under Most viewed: nothing for an item never viewed. */
export function viewedCaption(count: number): string | null {
  if (count <= 0) return null;
  return count === 1 ? "Viewed once" : `Viewed ${count.toLocaleString()} times`;
}

/** DERIVED: target card widths for the card sizes; the column count follows the window. */
export const CARD_WIDTH: Record<CardSize, number> = { small: 180, medium: 260, large: 380 };

export function columnsFor(width: number, size: CardSize, gap: number): number {
  const n = Math.round((width + gap) / (CARD_WIDTH[size] + gap));
  return Math.max(2, Math.min(8, n));
}
