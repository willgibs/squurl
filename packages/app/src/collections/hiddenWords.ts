// What is said of a hidden collection. Out of sight is all it is: no word here promises a lock.
import type { Collection, CollectionsHideResult } from "@squurl/api/types";
import { plural } from "../shell/messages.ts";
import { displayName } from "./names.ts";

/** Over the hidden collections, once: what hiding does, and what it does not. */
export const HIDDEN_LINE = "Out of sight, not locked. The files stay where they are in Finder.";

/** The collections inside a hidden one, which are hidden with it. */
export function insideWords(inside: readonly Pick<Collection, "name">[]): string {
  const [first] = inside;
  if (!first) return "";
  return inside.length === 1
    ? `${displayName(first)} inside`
    : `${plural(inside.length, "collection")} inside`;
}

/**
 * Of the hidden collections in one that is deleted. It does not name them: the one that was deleted was in
 * sight, perhaps on a screen that others see.
 */
export function stayHiddenWords(inside: readonly unknown[]): string {
  if (inside.length === 0) return "";
  const stay = inside.length === 1 ? "stays" : "stay";
  return `${plural(inside.length, "collection")} inside it ${stay} in Hidden`;
}

/** Where a collection went as it was hidden, and which of its items another one keeps in sight. */
export function hidWords(
  c: Pick<Collection, "name">,
  inside: readonly Pick<Collection, "name">[],
  { items, stay }: Pick<CollectionsHideResult, "items" | "stay">,
): string {
  const [first] = inside;
  const name = displayName(c);
  const went = !first
    ? `${name} is in Hidden now`
    : inside.length === 1
      ? `${name} and ${displayName(first)} inside it are in Hidden now`
      : `${name} and the ${inside.length} collections inside it are in Hidden now`;
  // Its own page and its shelf count what is in it alone, so a total of all of them is not said.
  return stay ? `${went}. ${stayWords(first ? undefined : items, stay)}` : went;
}

/** `items`: how many it holds, where that is the number its own page shows. */
function stayWords(
  items: number | undefined,
  stay: NonNullable<CollectionsHideResult["stay"]>,
): string {
  const [a, b, more] = stay.collections;
  const where =
    !a || more
      ? "in other collections"
      : b
        ? `in ${displayName(a)} or ${displayName(b)}`
        : `in ${displayName(a)}`;
  const n = stay.items;
  if (items === undefined) {
    return n === 1
      ? `1 item in them is also ${where} and stays in sight`
      : `${n.toLocaleString("en-US")} items in them are also ${where} and stay in sight`;
  }
  if (items === 1) return `Its item is also ${where} and stays in sight`;
  if (n === items)
    return `All ${items.toLocaleString("en-US")} items are also ${where} and stay in sight`;
  const of = `${n.toLocaleString("en-US")} of its ${items.toLocaleString("en-US")} items`;
  return n === 1
    ? `${of} is also ${where} and stays in sight`
    : `${of} are also ${where} and stay in sight`;
}
