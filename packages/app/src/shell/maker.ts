// Who made what a save shows, as its file or its page says it or as the person wrote it.
import type { Item } from "@squurl/api/types";
import { cleanName } from "./labels.ts";

/** The longest name kept (`Item.author`). */
export const MAKER_MAX = 200;

/** The maker's name as it is shown, a stranger's text like every other; empty where nobody says it. */
export const makerOf = (item: Pick<Item, "author">): string => cleanName(item.author, MAKER_MAX);

/** How many of these are by whom, those with the most first; those that say nobody last, as "". */
export function makersOf(items: Iterable<Pick<Item, "author">>): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const name = makerOf(item);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => Number(!a.name) - Number(!b.name) || b.count - a.count);
}
