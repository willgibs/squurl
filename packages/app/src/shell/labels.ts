// What assistive technology calls a saved item, kept apart so the wording is tested without a DOM.
// Titles, page titles, file names and notes are untrusted (web pages and agents write them), so
// they are cleaned and shortened before they become a name. Names only ever reach attributes and
// textContent, never markup.
import type { Item, ItemKind } from "@squurl/api/types";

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

// Control characters become spaces; bidirectional controls, zero-width and other invisible
// format characters go, so a name cannot reverse or hide the words around it.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const INVISIBLE =
  /[\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

/** Longest name, in code points: enough to tell items apart, short enough to listen to. */
export const LABEL_MAX = 120;

/** Untrusted text as a one-line name: no controls or invisible characters, at most `max` code points. */
export function cleanName(text: string | undefined, max = LABEL_MAX): string {
  if (!text) return "";
  const flat = text.replace(INVISIBLE, "").replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  // By code point, so a cut never splits a surrogate pair.
  const points = Array.from(flat);
  return points.length > max
    ? `${points
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`
    : flat;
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
 * An item's accessible name: its title, else the page it came from, else its file name (unless
 * that is a hash), else the start of a note, else its kind and the day it was added.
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
  const file = cleanName(item.fileName);
  if (file && !MACHINE_NAME.test(file)) return file;
  const note = cleanName(item.note?.trim().split(/\r\n|[\n\r\u2028\u2029]/)[0], NOTE_CHARS);
  if (note) return note;
  const added = new Date(item.addedAt);
  const kind = KINDS[item.kind] ?? "Item";
  return Number.isNaN(added.getTime()) ? kind : `${kind}, added ${dateFormat.format(added)}`;
}
