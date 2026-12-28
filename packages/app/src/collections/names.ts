// Collection names are untrusted text: an agent can create and rename collections. They are only
// ever rendered as text, and always through these helpers, so a hostile name cannot reorder what
// the person reads, hide itself, spill over neighbouring lines or run on forever.
import type { Collection } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";

/** The contract's limit on a name, in code points (`CollectionName`). */
export const NAME_MAX = 200;

/** A name for a heading, a menu row, a toast or an accessible label (cut to 40 characters). */
export function displayName(c: Pick<Collection, "name">): string {
  return cleanUntrustedText(c.name) || "Untitled";
}

/** The whole name where the layout cuts it (a card or a rail row ellipsizes with CSS). */
export function fullName(c: Pick<Collection, "name">): string {
  return cleanUntrustedText(c.name, NAME_MAX) || "Untitled";
}

/** How many items its page shows: one that is hidden itself is in it and not shown there. */
export const shownItems = (c: Pick<Collection, "itemCount" | "hiddenItems">): number =>
  c.itemCount - (c.hiddenItems ?? 0);

/** Said when it changes where new items go: to a collection by its name, or to the Inbox again. */
export const savesWords = (name: string | null): string =>
  name === null ? "New items go to the Inbox again" : `New items go to ${name} now`;

/** A name the person typed, trimmed and cut to the contract's limit without splitting a character. */
export function typedName(text: string): string {
  return Array.from(text.trim()).slice(0, NAME_MAX).join("").trim();
}
