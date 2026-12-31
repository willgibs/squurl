// The rail's rows as Core API queries, and the words the library's views say about them.
import type {
  CollectionID,
  ItemFilter,
  ItemKind,
  ItemSort,
  RGB24,
  SearchID,
  TagID,
} from "@squurl/api/types";
import {
  type Condition,
  colorOf,
  type SearchOrder,
  searchOrders,
  type ViewQuery,
} from "@squurl/data";

export { SEARCH_ORDERS, type SearchOrder, searchOrders } from "@squurl/data";

export type FixedView = "all" | "inbox" | "hidden" | "trash";
/**
 * `tag:` is the library narrowed to one tag (opened from the command palette). `search:` is the
 * library under a kept search, whose words and conditions are the search field's own.
 */
export type ViewId =
  | FixedView
  | `collection:${CollectionID}`
  | `tag:${TagID}`
  | `search:${SearchID}`;
/**
 * The window's modes, in the switcher's order, which is also the order of their keys (Cmd+1,
 * Cmd+2, Cmd+3). The switcher, the keys and the palette's "Go to" commands are all made from this list; a
 * new mode also needs its page in Shell.tsx, its icon in builtins.ts and its row in the Mac's Go
 * menu (menuBar.ts).
 */
export const MODES = [
  { id: "library", label: "Library" },
  { id: "collections", label: "Collections" },
  { id: "boards", label: "Boards" },
] as const;
export type Mode = (typeof MODES)[number]["id"];

/** The card sizes the View menu and the command palette offer. */
export const CARD_SIZES = ["small", "medium", "large"] as const;
export type CardSize = (typeof CARD_SIZES)[number];
export const CARD_SIZE_LABELS: Record<CardSize, string> = {
  small: "Small",
  medium: "Medium",
  large: "Large",
};

/** Everything in a view at once, by color: the name of its button and its command. */
/** The sidebar's button: while it shows, and while it is hidden. */
export const RAIL_TOGGLE = ["Hide Sidebar", "Show Sidebar"] as const;
export const SEE_EVERYTHING = "See Everything";
/** Of what stands in the window then: one picture to save, copy, share or drag out. */
export const KEEP_AS_PICTURE = "Keep as Picture";

/** The orders of the Collections page's shelves. */
export const COLLECTION_SORT_IDS = ["custom", "updated", "name"] as const;
export type CollectionSort = (typeof COLLECTION_SORT_IDS)[number];
export const COLLECTION_SORT_LABELS: Record<CollectionSort, string> = {
  custom: "Your Order",
  updated: "Recently Updated",
  name: "Name",
};

/** The views at the top of the rail. */
export const FIXED_VIEWS: { id: FixedView; label: string }[] = [
  { id: "all", label: "All" },
  { id: "inbox", label: "Inbox" },
];
/** The two bins, pinned to the rail's foot however long the list above them grows. */
export const FOOT_VIEWS: { id: FixedView; label: string }[] = [
  { id: "hidden", label: "Hidden" },
  { id: "trash", label: "Trash" },
];

/**
 * The View menu's orders: the contract's `ItemSort`, one choice for the whole window. Most viewed
 * waits until the contract counts views (1.1.0): no command of 1.0.0 records one.
 */
export const ORDERS = ["newest", "oldest", "by_color"] as const satisfies readonly ItemSort[];
export const ORDER_LABELS: Record<(typeof ORDERS)[number] | SearchOrder, string> = {
  nearest_color: "Closest Color",
  best_match: "Best Match",
  newest: "Newest First",
  oldest: "Oldest First",
  by_color: "By Color",
};

/** What the grid shows, one after another over the window: its command. */
export const PLAY = "Play";
/** How long each thing stands while a view is played. */
export const PLAY_PACES = ["slow", "calm", "brisk"] as const;
export type Pace = (typeof PLAY_PACES)[number];

/** The orders everything at once can stand in (See Everything), and what the core is asked for each. */
export const WALL_ORDERS = ["color", "likeness", "time"] as const;
export type WallOrder = (typeof WALL_ORDERS)[number];
export const WALL_ORDER_LABELS: Record<WallOrder, string> = {
  color: "Color",
  likeness: "Likeness",
  time: "Time",
};
export const WALL_SORTS = {
  color: "by_color",
  likeness: "by_likeness",
  time: "oldest",
} as const satisfies Record<WallOrder, ItemSort>;

/**
 * The window's own orders where a "Like" chip rules. Its few pictures are put in another order
 * here, by what their records say, and a place by color is the core's to give.
 */
export const ALIKE_ORDERS = ORDERS.filter((o) => o !== "by_color");

/** Under a "Like" chip the Order holds "Most Alike" first. */
export type ViewOrder = ItemSort | "alike";
export const ALIKE_LABEL = "Most Alike";
/** An order chosen in the View menu under a search: for that color only, or while it has words. */
export interface ChosenSort {
  color: RGB24 | null;
  sort: ItemSort;
}

/**
 * The order a search sends, or null when the window's stored order stands. It starts in its own
 * first order unless another was chosen under it; the stored order is never touched.
 */
export function searchOrder(
  chips: readonly Condition[],
  text: string,
  chosen: ChosenSort | null,
): ItemSort | null {
  const orders = searchOrders(chips, text);
  const [first] = orders;
  if (!first) return null;
  // Best Match chosen beside a color goes with the words: the core refuses it without them.
  const stands = [...ORDERS, ...orders].some((o) => o === chosen?.sort);
  return chosen && stands && chosen.color === colorOf(chips) ? chosen.sort : first;
}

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
/** Those a menu names: posts only where the library holds one (`posts`), or while they are chosen. */
export const kindsOffered = (posts: boolean, chosen: readonly ItemKind[] = []) =>
  KINDS.filter((k) => k.id !== "post" || posts || chosen.includes("post"));
const kind = (id: ItemKind) => KINDS.find((k) => k.id === id) ?? { id, label: id, word: id };

/** The orders of the Boards page. */
export const BOARD_SORT_IDS = ["edited", "name"] as const;
export type BoardSort = (typeof BOARD_SORT_IDS)[number];
export const BOARD_SORT_LABELS: Record<BoardSort, string> = {
  edited: "Last Edited",
  name: "Name",
};

export const collectionView = (id: CollectionID): ViewId => `collection:${id}`;

export function collectionOf(view: ViewId): CollectionID | null {
  return view.startsWith("collection:") ? (view.slice(11) as CollectionID) : null;
}

export const tagView = (id: TagID): ViewId => `tag:${id}`;

export function tagOf(view: ViewId): TagID | null {
  return view.startsWith("tag:") ? (view.slice(4) as TagID) : null;
}

export const searchView = (id: SearchID): ViewId => `search:${id}`;

export function searchOf(view: ViewId): SearchID | null {
  return view.startsWith("search:") ? (view.slice(7) as SearchID) : null;
}

/**
 * The query behind a view, with the window's order and kinds (one choice for every view of the
 * library). The Inbox is the library items in no collection (`unsorted`).
 */
export function queryFor(
  view: ViewId,
  text: string,
  order: ItemSort = "newest",
  kinds: readonly ItemKind[] = [],
  /** The search's conditions: every one must hold. */
  conditions: ItemFilter = {},
): ViewQuery {
  const filter: ItemFilter = { ...conditions };
  const collection = collectionOf(view);
  const tag = tagOf(view);
  // The view's collection or tag joins the chips' ids, once.
  const join = <T>(ids: readonly T[], id: T) => (ids.includes(id) ? [...ids] : [...ids, id]);
  if (collection) filter.collectionIds = join(filter.collectionIds ?? [], collection);
  else if (tag) filter.tagIds = join(filter.tagIds ?? [], tag);
  else if (view === "inbox") filter.scope = "unsorted";
  else if (view === "hidden") filter.scope = "hidden";
  else if (view === "trash") filter.scope = "trash";
  if (kinds.length > 0) filter.kinds = [...kinds];
  const t = text.trim();
  if (t) filter.text = t.slice(0, 500);
  return { filter, sort: order };
}

/** The line under the toolbar that says what a view holds, or null. */
export function viewLine(view: ViewId): string | null {
  return view === "inbox" ? "Items that are in no collection yet." : null;
}

/**
 * A view as a sentence names it: its name as the rail shows it, with "the" before Inbox, Trash
 * and the library. A tag view shows All in the rail, so it is the library.
 */
export function placeName(view: ViewId, collectionName: string): string {
  if (collectionOf(view)) return collectionName;
  if (tagOf(view) || searchOf(view) || view === "all") return "the library";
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

/** Target card widths for the card sizes; the column count follows the window. */
export const CARD_WIDTH: Record<CardSize, number> = { small: 180, medium: 260, large: 380 };

/** The most columns the grid draws (the grid's MAX_GRID_COLUMNS). */
const MOST_COLUMNS = 8;

/**
 * The columns for a size at a width: as many as cards near the size's width fill, Large at
 * least one, and always fewer for a larger size, so each size looks different at every width (at
 * 720 Large would otherwise be Medium's two). Only Large at the narrowest and Small and Medium at
 * the widest are moved by that.
 */
export function columnsFor(width: number, size: CardSize, gap: number): number {
  const near = (s: CardSize) => Math.round((width + gap) / (CARD_WIDTH[s] + gap));
  const large = Math.max(1, Math.min(MOST_COLUMNS - 2, near("large")));
  if (size === "large") return large;
  const medium = Math.max(large + 1, Math.min(MOST_COLUMNS - 1, near("medium")));
  if (size === "medium") return medium;
  return Math.max(medium + 1, Math.min(MOST_COLUMNS, near("small")));
}
