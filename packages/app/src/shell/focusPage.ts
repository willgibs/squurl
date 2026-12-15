// A save without a picture opens as what it is (lane KC2, R10-4): a note as a page, a link with no
// picture as a card, a file with no preview as a panel. Kept apart from the component so the rule
// and the words are tested without a DOM. Every string from the record passes the shared cleaner.
import type { Item } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { shortAddress, siteOf } from "./address.ts";
import { byteWords, fileWords, kindWords } from "./details.ts";
import { cleanName, itemLabel } from "./labels.ts";

/** What the focused view draws in place of a picture. */
export type FocusPage =
  | { kind: "note"; title: string; lines: string[] }
  | {
      kind: "link";
      /** The address to open; null for a record saved before links kept one (no button). */
      url: string | null;
      site: string;
      letter: string;
      title: string;
      /** The short address, or null where it already stands as the title. */
      address: string | null;
    }
  | { kind: "file"; name: string; facts: string };

/** Longer than any title a page shows whole; the page wraps it. */
const TITLE_MAX = 1000;
/** A note line's cap, in characters as the person sees them: past any note anyone writes. */
const LINE_MAX = 100_000;
const BREAK = /\r\n|[\n\r\u2028\u2029]/;

// Records are replaced, never mutated, when they change (as labels.ts relies on).
const pages = new WeakMap<Item, FocusPage | null>();

/**
 * The page the focused view shows for `item`, or null where it shows the picture. `words` is
 * whether the save has no picture to show: its card is a words card (KC1's rule), or the focused
 * picture failed for good. A note is always a page; an image, a GIF or a video never is.
 */
export function pageOf(item: Item, words: boolean): FocusPage | null {
  if (item.kind === "note") return pageText(item);
  if (!words) return null;
  if (item.kind === "url" || item.kind === "post" || item.kind === "file") return pageText(item);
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
    const named = cleanName(item.title, TITLE_MAX) || cleanName(item.sourceTitle, TITLE_MAX);
    const address = url ? shortAddress(url) : "";
    const site = url ? siteOf(url) : "";
    return {
      kind: "link",
      url,
      site,
      letter: site.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? "",
      title: named || address || itemLabel(item),
      address: named && address ? address : null,
    };
  }
  if (item.kind === "file") {
    const facts = [kindWords(item), item.byteSize !== undefined ? byteWords(item.byteSize) : ""];
    return {
      kind: "file",
      name: fileWords(item) || itemLabel(item),
      facts: facts.filter(Boolean).join(" · "),
    };
  }
  return null;
}
