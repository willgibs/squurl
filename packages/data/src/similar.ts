// More like this: the pictures nearest to one, as the grid's list.
// `items.similar` answers at most 200 rows in one call, nearest first, with no cursor, so the
// list is one call; "Show 50 More" asks again with a larger limit. The other conditions are the
// call's filter. Another order re-sorts the same set by the records' fields. A picture that is not
// saved is asked about by its look (`items.likePicture`), and all else is the same.
import { SIMILAR_LIMIT_DEFAULT, SIMILAR_LIMIT_MAX } from "@squurl/api/limits-first";
import type {
  ChangeEntity,
  Item,
  ItemID,
  ItemSort,
  ItemsLikePictureResult,
  ItemsQueryResult,
  ItemsSimilarResult,
  LayoutRow,
  SimilarState,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { chunk, LIMITS } from "./limits.ts";
import { ItemQuery, rowOf, type ViewQuery } from "./query.ts";

/** The first ask, each step of "Show 50 More", and the most the core answers. */
export const LIKE_FIRST = SIMILAR_LIMIT_DEFAULT;
export const LIKE_STEP = 50;
export const LIKE_MOST = SIMILAR_LIMIT_MAX;

/**
 * Whether an item has a picture to compare: its `analysis` is pending or done. The contract gives
 * `analysis` to every item with a still picture of its own, a PDF's first page among them, and
 * leaves it off notes, other files and links without one, and both cores compare
 * exactly the items they read (the Mac core's `items.similar` answers no picture for the rest).
 * A `mime` says nothing here: a file has one. A picture that could not be read (`failed`) has
 * nothing to compare either.
 */
export function hasPicture(item: Item | undefined): boolean {
  return item?.analysis === "pending" || item?.analysis === "done";
}

/** What the list asks for: the picture, how many, and the order (null: most alike first). */
export interface LikeAsk {
  /** Null for a picture that is not saved, which its `look` stands for. */
  id: ItemID | null;
  look?: string;
  limit: number;
  sort: ItemSort | null;
}

/** The line at the grid's end and the limit "Show 50 More" asks for (null: no button). */
export interface LikeEnd {
  text: string;
  more: number | null;
}

/**
 * The end line for `got` rows of `asked`, by the answer's state; `reading` is the count of
 * pictures still being read (the reading note's), null when unknown. Null with no rows when the
 * core has finished (`ready` or `none`): the grid shows the built "No results" instead. While it
 * is still reading, no rows yet is not "No results": the pending line stands alone.
 */
export function likeEnd(
  asked: number,
  got: number,
  state: SimilarState,
  reading: number | null,
): LikeEnd | null {
  if (got === 0 && state !== "pending") return null;
  const full = got >= asked;
  const more = full && asked < LIKE_MOST ? Math.min(asked + LIKE_STEP, LIKE_MOST) : null;
  let text: string;
  if (state === "pending") {
    text =
      reading !== null && reading > 0
        ? `Squurl is still reading ${reading.toLocaleString("en-US")} ${reading === 1 ? "picture" : "pictures"}. More may appear.`
        : "Squurl is still reading pictures. More may appear.";
  } else if (full && asked >= LIKE_MOST) text = "That is as far as it goes.";
  else if (got === 1) text = "This is the 1 picture that looks most like it.";
  else text = `These are the ${got} pictures that look most like it.`;
  return { text, more };
}

/** The rows in another order: newest or oldest added, or most viewed; ties keep the nearest first. */
export function sortRows(
  rows: readonly LayoutRow[],
  records: ReadonlyMap<ItemID, Item>,
  sort: ItemSort,
): LayoutRow[] {
  const key = (r: LayoutRow): number => {
    const item = records.get(r[0]);
    if (!item) return Number.NEGATIVE_INFINITY;
    if (sort === "most_viewed") return item.viewCount;
    const t = Date.parse(item.addedAt);
    return sort === "oldest" ? -t : t;
  };
  return [...rows].sort((a, b) => key(b) - key(a));
}

/**
 * One "More Like This" list, shaped as the grid's live query. The picture asked about is its first,
 * whatever the order and the other conditions: it is what the rest is compared with. Where nothing is
 * like it there is no list.
 */
export class SimilarQuery extends ItemQuery {
  /** The core's last answer: `ready`, `pending` or `none`; null until it has answered. */
  state: SimilarState | null = null;
  /** How many pictures the last answer held, without the one asked about. */
  got = 0;
  /** The item that holds the very file that was asked about, where that is not saved itself. */
  same: ItemID | null = null;
  /** How far the nearest of them is; null with none. */
  distance: number | null = null;
  private readonly stateListeners = new Set<() => void>();

  constructor(
    client: CoreClient,
    query: ViewQuery,
    /** What it asks; "Show 50 More" raises the limit in place (`more`). */
    public like: LikeAsk,
  ) {
    super(client, query);
  }

  /** Asks again with a larger limit; the new rows replace the old, the grid kept where it is. */
  more(limit: number): Promise<void> {
    if (limit === this.like.limit) return Promise.resolve();
    this.like = { ...this.like, limit };
    return this.refresh();
  }

  protected override async fetchPage(): Promise<ItemsQueryResult> {
    const [res, own] = await Promise.all([this.ask(), this.own()]);
    const near = this.like.sort ? await this.sorted(res.rows, this.like.sort) : res.rows;
    const rows = own && near.length > 0 ? [own.row, ...near] : near;
    this.state = res.state;
    this.got = near.length;
    this.same = "same" in res ? (res.same ?? null) : null;
    this.distance = res.distances[0] ?? null;
    for (const l of this.stateListeners) l();
    // Beside the rows by position, and these may stand in another order now.
    const ids = new Set(res.pages?.map((i) => res.rows[i]?.[0]));
    if (own?.isPage) ids.add(own.row[0]);
    const pages = rows.flatMap((row, i) => (ids.has(row[0]) ? [i] : []));
    return { rows, total: rows.length, cursor: null, ...(pages.length > 0 && { pages }) };
  }

  private ask(): Promise<ItemsSimilarResult | ItemsLikePictureResult> {
    const { id, look, limit } = this.like;
    const { filter } = this.query;
    if (id !== null) return this.client.call("items.similar", { id, limit, filter });
    const picture = { kind: "look" as const, look: look ?? "" };
    return this.client.call("items.likePicture", { picture, limit, filter });
  }

  /** The row of the picture asked about; none where that is not saved, or not to be seen here. */
  private async own(): Promise<{ row: LayoutRow; isPage: boolean } | null> {
    const { id } = this.like;
    if (id === null) return null;
    const { items } = await this.client.call("items.get", { ids: [id] });
    const [item] = items;
    if (!item || item.trashedAt || item.hiddenAt || item.outOfSight) return null;
    const [own, w, h, color, , isPage = false] = rowOf(item);
    return { row: [own, w, h, color], isPage };
  }

  private async sorted(rows: readonly LayoutRow[], sort: ItemSort): Promise<LayoutRow[]> {
    const records = new Map<ItemID, Item>();
    const ids = rows.map((r) => r[0]);
    const parts = chunk(ids, LIMITS.getIds).filter((p) => p.length > 0);
    for (const res of await Promise.all(
      parts.map((part) => this.client.call("items.get", { ids: part })),
    )) {
      for (const item of res.items) records.set(item.id, item);
    }
    return sortRows(rows, records, sort);
  }

  /** Which saves are alike, and how much, the core alone can say. */
  protected override get isPlain(): boolean {
    return false;
  }

  /** While pictures are still being read, `analysis.ready` (text in the feed) asks again. */
  override affectedBy(entities: readonly ChangeEntity[]): boolean {
    if (this.state === "pending" && entities.includes("item_text")) return true;
    return super.affectedBy(entities);
  }

  /** What was read then can come into the list: likeness goes by the picture's analysis alone. */
  protected override decidedBy(entities: readonly ChangeEntity[]): boolean {
    if (this.state === "pending" && entities.includes("item_text")) return true;
    return super.decidedBy(entities);
  }

  /** Called after each answer of the core (the end line follows its state and rows). */
  subscribeState(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  override dispose(): void {
    this.stateListeners.clear();
    super.dispose();
  }
}
