// What assistive technology calls a saved item, kept apart so the wording is tested without a DOM.
// Titles, page titles, file names and notes are untrusted (web pages and agents write them), so
// they are cleaned and shortened before they become a name. Names only ever reach attributes and
// textContent, never markup.
import type { Item, ItemKind } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { shortAddress } from "./address.ts";

const KINDS: Record<ItemKind, string> = {
  image: "Image",
  gif: "GIF",
  video: "Video",
  url: "Link",
  post: "Post",
  note: "Note",
  file: "File",
};

// A content hash or a UUID, with or without an extension: a name nobody chose.
const MACHINE_NAME =
  /^(?:[0-9a-f]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.[a-z0-9]{1,8})?$/i;

/** Longest name, in characters as the person sees them: enough to tell items apart, short to hear. */
export const LABEL_MAX = 120;

/** Untrusted text as a one-line name, through the shared cleaner in `@squurl/ui`. */
export function cleanName(text: string | undefined, max = LABEL_MAX): string {
  return text ? cleanUntrustedText(text, max) : "";
}

/** The longest tag name shown, in characters as the person sees them. */
export const TAG_MAX = 60;

/**
 * A tag's name for a chip, a picker row, a toast or an accessible label. Tag names are untrusted
 * (an agent or an import names a tag), so they are only ever shown through here.
 */
export function tagName(tag: { readonly name: string }): string {
  return cleanUntrustedText(tag.name, TAG_MAX) || "Tag";
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const NOTE_CHARS = 80;

// Records are replaced, never mutated, when they change, so a name is worked out once per record
// however often the grid renders it.
const cache = new WeakMap<Item, string>();

/**
 * An item's accessible name: its title, else the page it came from, else a link's address, else
 * its file name (unless that is a hash), else the start of a note, else its kind and the day it
 * was added.
 */
export function itemLabel(item: Item): string {
  let label = cache.get(item);
  if (label === undefined) {
    label = compute(item);
    cache.set(item, label);
  }
  return label;
}

function compute(item: Item): string {
  const title = cleanName(item.title);
  if (title) return title;
  const source = cleanName(item.sourceTitle);
  if (source) return source;
  // A link saved by its address alone is named by it, as its card shows it (lane KC1).
  if ((item.kind === "url" || item.kind === "post") && item.url) {
    const address = cleanName(shortAddress(item.url));
    if (address) return address;
  }
  const file = cleanName(item.fileName);
  if (file && !MACHINE_NAME.test(file)) return file;
  const note = cleanName(item.note?.trim().split(/\r\n|[\n\r\u2028\u2029]/)[0], NOTE_CHARS);
  if (note) return note;
  const added = new Date(item.addedAt);
  const kind = KINDS[item.kind] ?? "Item";
  return Number.isNaN(added.getTime()) ? kind : `${kind}, added ${dateFormat.format(added)}`;
}
