// What assistive technology calls a saved item, kept apart so the wording is tested without a DOM.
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

const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const NOTE_CHARS = 80;

/**
 * An item's accessible name: its title, else the page it came from, else its file name (unless
 * that is a hash), else the start of a note, else its kind and the day it was added.
 */
export function itemLabel(item: Item): string {
  const title = item.title?.trim();
  if (title) return title;
  const source = item.sourceTitle?.trim();
  if (source) return source;
  const file = item.fileName?.trim();
  if (file && !MACHINE_NAME.test(file)) return file;
  const note = item.note?.trim().split("\n")[0]?.trim();
  if (note) return note.length > NOTE_CHARS ? `${note.slice(0, NOTE_CHARS - 1)}…` : note;
  const added = new Date(item.addedAt);
  const kind = KINDS[item.kind] ?? "Item";
  return Number.isNaN(added.getTime()) ? kind : `${kind}, added ${dateFormat.format(added)}`;
}
