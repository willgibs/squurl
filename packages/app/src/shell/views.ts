// The rail's rows as Core API queries.
import type { CollectionID, ItemFilter, TagID } from "@squurl/api/types";
import type { ViewQuery } from "@squurl/data";

export type FixedView = "all" | "inbox" | "rediscover" | "hidden" | "trash";
/** `tag:` is the library narrowed to one tag (opened from the command palette). */
export type ViewId = FixedView | `collection:${CollectionID}` | `tag:${TagID}`;
export type Mode = "library" | "collections" | "boards";
/** The card sizes the View button and the command palette offer. */
export const CARD_SIZES = ["small", "medium", "large"] as const;
export type CardSize = (typeof CARD_SIZES)[number];

export const FIXED_VIEWS: { id: FixedView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "inbox", label: "Inbox" },
  { id: "rediscover", label: "Rediscover" },
  { id: "hidden", label: "Hidden" },
  { id: "trash", label: "Trash" },
];

export const collectionView = (id: CollectionID): ViewId => `collection:${id}`;

export function collectionOf(view: ViewId): CollectionID | null {
  return view.startsWith("collection:") ? (view.slice(11) as CollectionID) : null;
}

export const tagView = (id: TagID): ViewId => `tag:${id}`;

export function tagOf(view: ViewId): TagID | null {
  return view.startsWith("tag:") ? (view.slice(4) as TagID) : null;
}

/**
 * The query behind a view. Inbox is the library items in no collection (`unsorted`).
 * DERIVED: Rediscover is the library oldest first, until the core has a resurfacing query.
 */
export function queryFor(view: ViewId, text: string): ViewQuery {
  const filter: ItemFilter = {};
  let sort: ViewQuery["sort"] = "newest";
  const collection = collectionOf(view);
  const tag = tagOf(view);
  if (collection) filter.collectionId = collection;
  else if (tag) filter.tagId = tag;
  else if (view === "inbox") filter.scope = "unsorted";
  else if (view === "hidden") filter.scope = "hidden";
  else if (view === "trash") filter.scope = "trash";
  else if (view === "rediscover") sort = "oldest";
  const t = text.trim();
  if (t) filter.text = t.slice(0, 500);
  return { filter, sort };
}

/** DERIVED: target card widths for the size menu; the column count follows the window. */
export const CARD_WIDTH: Record<CardSize, number> = { small: 180, medium: 260, large: 380 };

export function columnsFor(width: number, size: CardSize, gap: number): number {
  const n = Math.round((width + gap) / (CARD_WIDTH[size] + gap));
  return Math.max(2, Math.min(8, n));
}
