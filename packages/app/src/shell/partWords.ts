// What only the parts say (parts.ts), in a file of its own: messages.ts comes whole with the first screen.
import { cleanUntrustedText } from "@squurl/ui";
import { daysLeft, FSI, PDI, plural } from "./messages.ts";

/** What a collection's page shows: "16 items", or "3 of 16 items" while a search narrows it. */
export const itemsShown = (whole: number, found: number | null = null): string =>
  found === null
    ? plural(whole, "item")
    : `${found.toLocaleString("en-US")} of ${plural(whole, "item")}`;

/** The mark on a place of a board whose item is in the Trash: "In the Trash, 23 days left". */
export function boardDaysLeft(trashedAt: string | undefined, now: number): string | null {
  const left = daysLeft(trashedAt, now);
  return left && `In the Trash, ${left[0]?.toLowerCase()}${left.slice(1)}`;
}

/** What `app.info` allows for a version or a build. */
export const VERSION_MAX = 32;

/**
 * A version from the shell, or from the update feed, as a line shows it: cleaned, at most 32
 * characters, and isolated (FSI ... PDI) so it cannot reorder the sentence around it. Empty when
 * nothing is left to show.
 */
export function shownVersion(version: string): string {
  const v = cleanUntrustedText(version, VERSION_MAX);
  return v ? `${FSI}${v}${PDI}` : "";
}

/** The card at the foot of the rail while the app runs from a temporary place (R11-4, w4). */
export const PLACE_TITLE = "Move Squurl to Applications";

export const PLACE_TEXT = "It is running from a temporary place, so browsers cannot reach it.";

export const missingFileRow = (fileName: string): string => `${fileName} · missing`;

/**
 * What opening an earlier copy of a library that does not open costs. `named`: the library was named just
 * before, since another one is open, which "the library" would be.
 */
export const copyLoss = (when: string, named = false): string => {
  const [it, its] = named ? ["it", "its"] : ["the library", "the library’s"];
  return `Items added and changes made after ${when} will not be in ${it}. Their files stay in ${its} folder, and the damaged library is kept.`;
};
