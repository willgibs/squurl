// Collection names are untrusted text: an agent can create and rename collections. They are only
// ever rendered as text, and always through these helpers, so a hostile name cannot reorder what
// the person reads, hide itself, spill over neighbouring lines or run on forever.
import type { Collection } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";

/** The contract's limit on a name, in code points (`CollectionName`). */
export const NAME_MAX = 200;

/** What a name for a heading, a menu row, a toast or an accessible label is cut to. */
const SHORT = 40;

/**
 * A name cut to 40 characters. Of a deep folder's way ("Logos / Old / 2019") its last name stays, by
 * which it differs from those beside it.
 */
export function displayName(c: Pick<Collection, "name">): string {
  const whole = cleanUntrustedText(c.name, NAME_MAX);
  const at = whole.lastIndexOf(" / ");
  if (at < 0 || whole.length <= SHORT) return cleanUntrustedText(whole, SHORT) || "Untitled";
  const last = cleanUntrustedText(whole.slice(at + 3), SHORT - 12);
  return `${cleanUntrustedText(whole.slice(0, at), SHORT - 3 - last.length)} / ${last}`;
}

/** The whole name where the layout cuts it (a card or a rail row ellipsizes with CSS). */
export function fullName(c: Pick<Collection, "name">): string {
  return cleanUntrustedText(c.name, NAME_MAX) || "Untitled";
}

/**
 * Where a collection lies, for those called like another: "Posters, in Harbor". The sidebar shows it by how
 * far in the row stands, which a screen reader does not say.
 */
export function placesOfTwins(all: readonly Collection[]): Map<Collection["id"], string> {
  const called = new Map<string, number>();
  for (const c of all) called.set(fullName(c), (called.get(fullName(c)) ?? 0) + 1);
  const places = new Map<Collection["id"], string>();
  if (called.size === all.length) return places;
  const byId = new Map(all.map((c) => [c.id, c]));
  for (const c of all) {
    const parent = c.parentId && byId.get(c.parentId);
    if (parent && (called.get(fullName(c)) ?? 0) > 1) places.set(c.id, `in ${displayName(parent)}`);
  }
  return places;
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
