// A save without a picture opens as what it is, set as type on the ground: a
// note's words, a link's address, a file's type and name. Kept apart from the component so the rule
// and the words are tested without a DOM. Every string from the record passes the shared cleaner.
import type { Item } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { addressParts } from "./address.ts";
import { factWords, isUndrawn, typeWord } from "./details.ts";
import { cleanName, itemLabel, itemName } from "./labels.ts";

/** What the focused view draws in place of a picture. */
export type FocusPage =
  | { kind: "note"; title: string; lines: string[] }
  | {
      kind: "link";
      /** The address to open; null for a record saved before links kept one (no button). */
      url: string | null;
      /** The short address, the site first and then each segment; empty without one. */
      parts: string[];
      /** Its own title, "" for none: the address is then all it says. */
      title: string;
    }
  | { kind: "file"; name: string; type: string; facts: string };

/** Longer than any title a page shows whole; the page wraps it. */
const TITLE_MAX = 1000;
/** A note line's cap, in characters as the person sees them: past any note anyone writes. */
const LINE_MAX = 100_000;
const BREAK = /\r\n|[\n\r\u2028\u2029]/;

/**
 * How many times its type size a word is wide, set in the semibold as closely as on a sheet, and never
 * less than it is: letters by their real widths in a few groups, a script beyond Latin as a square.
 */
export function emsWide(word: string): number {
  let ems = 0;
  for (const ch of word) {
    if (/[ijlI1.,:;'|!-]/.test(ch)) ems += 0.26;
    else if (/[frt/]/.test(ch)) ems += 0.36;
    else if (/[mwMW@%]/.test(ch)) ems += 0.87;
    else if (/[a-z0-9]/.test(ch)) ems += 0.54;
    else ems += ch.charCodeAt(0) < 0x250 ? 0.7 : 1;
  }
  return ems;
}

// Records are replaced, never mutated, when they change (as labels.ts relies on).
const pages = new WeakMap<Item, FocusPage | null>();

/**
 * The page the focused view shows for `item`, or null where it shows the picture. `words` is
 * whether the save has no picture to show: its card is a words card, or the focused
 * picture failed for good. A note is always a page; a GIF or a video never is, and of images only an
 * SVG that is not drawn.
 */
export function pageOf(item: Item, words: boolean): FocusPage | null {
  if (item.kind === "note") return pageText(item);
  if (!words) return null;
  if (item.kind === "url" || item.kind === "post" || item.kind === "file" || isUndrawn(item))
    return pageText(item);
  return null;
}

/** The words of an item's page, worked out once per record. */
export function pageText(item: Item): FocusPage | null {
  let p = pages.get(item);
  if (p === undefined) {
    p = compute(item);
    pages.set(item, p);
  }
  return p;
}

/** The page of a save whose original stays a file here: its type and its name. */
export const filePage = (item: Item): FocusPage => ({
  kind: "file",
  name: itemName(item) || itemLabel(item),
  type: typeWord(item),
  facts: factWords(item).join(" · "),
});

function compute(item: Item): FocusPage | null {
  if (item.kind === "note") {
    const lines = (item.note ?? "").split(BREAK).map((line) => cleanUntrustedText(line, LINE_MAX));
    // The note's own breaks stay, blank lines between paragraphs included; none at either end.
    while (lines.length > 0 && lines[0] === "") lines.shift();
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    const title = cleanName(item.title, TITLE_MAX);
    return { kind: "note", title: title || lines.length > 0 ? title : itemLabel(item), lines };
  }
  if (item.kind === "url" || item.kind === "post") {
    const url = item.url || null;
    const title = cleanName(item.title, TITLE_MAX);
    // With no address and no title of its own it still says what it is.
    return {
      kind: "link",
      url,
      parts: url ? addressParts(url) : [],
      title: title || (url ? "" : itemName(item) || itemLabel(item)),
    };
  }
  return item.kind === "file" || isUndrawn(item) ? filePage(item) : null;
}
