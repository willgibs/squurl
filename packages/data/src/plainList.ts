// The rule of a plain list, as the core has it: which saves are in it, and which comes first. With it
// a view follows a change by reading the records of the saves it names, and no page again.
//
// It mirrors the conditions of a filter that a record answers by itself, and the two orders by when a
// save was added: `LibraryStore.matching` and `queryLayout` in the core (native/Sources/SquurlStore/
// LibraryStore+Items.swift). Whatever else a list goes by (words, a color, a batch, how it is read)
// is the core's alone: such a list is not plain, and neither is one with a condition this file does not
// know. `plainList.test.ts` holds the two to each other. Should they ever part, the list is wrong
// until its pages are next read, whose answer replaces it.
import type { Item, ItemFilter, ItemID } from "@squurl/api/types";
import type { ViewQuery, ViewRow } from "./query.ts";

const KNOWN: ReadonlySet<string> = new Set<keyof ItemFilter>([
  "scope",
  "collectionIds",
  "tagIds",
  "untagged",
  "kinds",
  "addedAfter",
  "addedBefore",
]);

export function isPlain({ filter, sort }: ViewQuery): boolean {
  if (sort !== "newest" && sort !== "oldest") return false;
  return Object.entries(filter).every(([key, value]) => value === undefined || KNOWN.has(key));
}

/** Whether a save is in a plain list. */
export function belongs(item: Item, filter: ItemFilter): boolean {
  const { trashedAt, hiddenAt, collectionIds, tags, kind } = item;
  const scope = filter.scope ?? "library";
  if ((trashedAt !== undefined) !== (scope === "trash")) return false;
  if (scope === "hidden" ? hiddenAt === undefined : inLibrary(scope) && hiddenAt !== undefined)
    return false;
  if (scope === "unsorted" && collectionIds.length > 0) return false;
  const added = Date.parse(item.addedAt);
  return (
    (filter.collectionIds ?? []).every((id) => collectionIds.includes(id)) &&
    (filter.tagIds ?? []).every((id) => tags.some((tag) => tag.id === id)) &&
    !(filter.untagged && tags.length > 0) &&
    (filter.kinds?.length ? filter.kinds.includes(kind) : true) &&
    (filter.addedAfter === undefined || added > Date.parse(filter.addedAfter)) &&
    (filter.addedBefore === undefined || added < Date.parse(filter.addedBefore))
  );
}

/** Where what is hidden is not shown. In the Trash and in everything it is. */
const inLibrary = (scope: ItemFilter["scope"]) => scope === "library" || scope === "unsorted";

/** Below 0 when `a` comes before `b`. */
function order(a: Item, b: Item, sort: ViewQuery["sort"]): number {
  const newer = Date.parse(b.addedAt) - Date.parse(a.addedAt) || (a.id > b.id ? -1 : 1);
  return a.id === b.id ? 0 : sort === "oldest" ? -newer : newer;
}

/** A save, and the row it has, or for one that came the row it stands before. */
interface Placed {
  item: Item;
  at: number;
}

/** What a change did to a list, in the places its rows had before it. */
export interface Followed {
  stay: Placed[];
  /** The rows of saves that are in the list no more. */
  gone: ReadonlySet<number>;
  /** In the list's order. */
  come: Placed[];
}

/** How many rows of the list are asked at a time when they were added. */
const PROBES = 64;
/** So many pages are no more to read than the search for a place in them. */
const FEW_PAGES = 3;

/**
 * What the saves `named` have to do with a plain list now; null when it is less work to read its
 * pages, or they have to say it. `read` gives the records of saves, without those that do not exist
 * any more.
 */
export async function follow(
  { filter, sort }: ViewQuery,
  rows: readonly ViewRow[],
  named: readonly ItemID[],
  pages: number,
  read: (ids: ItemID[]) => Promise<ReadonlyMap<ItemID, Item>>,
): Promise<Followed | null> {
  // Most of what comes was saved last, so it stands before the first row, or after the last.
  const edge = sort === "oldest" ? rows.length - 1 : 0;
  const idOf = (at: number) => (rows[at] as ViewRow)[0];
  const first = await read([...new Set([...named, ...(rows.length > 0 ? [idOf(edge)] : [])])]);
  const asked = new Set(named);
  // A list can be long and what changed is little: one look at each row, and nothing kept of it.
  const places = new Map<ItemID, number>();
  for (const [at, [id]] of rows.entries()) if (asked.has(id)) places.set(id, at);

  const stay: Placed[] = [];
  const gone = new Set<number>();
  const open: { item: Item; from: number; to: number }[] = [];
  for (const id of asked) {
    const [item, at] = [first.get(id), places.get(id)];
    if (!item || !belongs(item, filter)) {
      if (at !== undefined) gone.add(at);
    } else if (at !== undefined) stay.push({ item, at });
    else open.push({ item, from: 0, to: rows.length });
  }
  open.sort((a, b) => order(a.item, b.item, sort));

  let records = first;
  let probes = rows.length > 0 ? [edge] : [];
  while (open.length > 0) {
    for (const at of probes) {
      const row = records.get(idOf(at));
      if (!row) return null;
      for (const one of open) {
        if (at < one.from || at >= one.to) continue;
        if (order(one.item, row, sort) < 0) one.to = at;
        else one.from = at + 1;
      }
    }
    const ranges = new Map<number, number>();
    for (const { from, to } of open) if (from < to) ranges.set(from, to);
    if (ranges.size === 0) break;
    if (pages <= FEW_PAGES || ranges.size > PROBES) return null;
    const each = Math.ceil(PROBES / ranges.size);
    probes = [
      ...new Set(
        [...ranges].flatMap(([from, to]) =>
          Array.from({ length: each }, (_, i) =>
            Math.floor(from + ((to - from) * (i + 1)) / (each + 1)),
          ),
        ),
      ),
    ];
    records = await read(probes.map(idOf));
  }
  return { stay, gone, come: open.map(({ item, from }) => ({ item, at: from })) };
}
