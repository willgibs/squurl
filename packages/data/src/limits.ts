// Contract limits the data layer works within (packages/api/README.md). Kept here as plain
// numbers so the interface does not import the schemas just to read them; `limits.test.ts`
// checks them against @squurl/api.

export const LIMITS = {
  /** `items.query` rows per page: 2,000 by default. */
  pageSize: 2000,
  /** `items.get` ids per call. */
  getIds: 500,
  /** Ids per call for trash, restore, hide, unhide, collections.addItems, tags.add. */
  ids: 5000,
  /** Tags, and collections, in one filter. */
  filterIds: 20,
  /** The words of one search, in code points. */
  searchText: 500,
  /** `items.matches` ids per call. */
  matchIds: 200,
  /** `items.media` ids per call. */
  mediaIds: 50,
  /** `items.add` inputs per call. */
  addInputs: 200,
  /** One encoded request envelope, in bytes. */
  requestBytes: 32 * 1024 * 1024,
  /** One `data` input's base64 text, in characters (about 21 MB of bytes). */
  base64Chars: 28_000_000,
} as const;

/** Splits a list into runs of at most `size`. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
