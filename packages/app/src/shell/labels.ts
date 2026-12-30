// What assistive technology calls a saved item, kept apart so the wording is tested without a DOM.
// Titles, page titles, file names and notes are untrusted (web pages and agents write them), so
// they are cleaned and shortened before they become a name. Names only ever reach attributes and
// textContent, never markup.
import { dateLocale } from "@squurl/api/date-locale";
import type { Item, ItemDescription, ItemKind } from "@squurl/api/types";
import { cleanUntrustedText } from "@squurl/ui";
import { shortAddress } from "./address.ts";
import { appCalled } from "./messages.ts";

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

/** What a search is called everywhere, by where it looks (`placeName`): "Search the library". */
export const searchIn = (place: string): string => `Search ${place}`;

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

const dateFormat = new Intl.DateTimeFormat(dateLocale(), {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** A note's first line, as a name: enough to know it by. */
const NOTE_CHARS = 80;
/** Longer than any title (500) or file name (255) the schema allows: a place cuts its own. */
const NAME_MAX = 1000;
const BREAK = /\r\n|[\n\r\u2028\u2029]/;

// Records are replaced, never mutated, when they change, so a name is worked out once per record
// however often the grid renders it.
const names = new WeakMap<Item, string>();
const cache = new WeakMap<Item, string>();

/**
 * The name an item goes by wherever words name it (lane IN1): its card, the Inspector's title, the
 * focused page, the palette, toasts and the announcer, one rule for all. Its title; else what its
 * kind is known by: a link its address, a file or a video its file name, a note its first line, a
 * picture the page it came from, then its file name; else the page it came from. A file name that
 * is a hash or a UUID names nothing. Empty when nothing names it: each place then says what it
 * says for a nameless item (the Inspector "Untitled", an accessible name the kind and the day).
 * Cleaned, and whole up to 1,000 characters: a place cuts it to its own room.
 */
export function itemName(item: Item): string {
  let name = names.get(item);
  if (name === undefined) {
    name = firstName(item);
    names.set(item, name);
  }
  return name;
}

function firstName(item: Item): string {
  const title = cleanName(item.title, NAME_MAX);
  if (title) return title;
  const page = () => cleanName(item.sourceTitle, NAME_MAX);
  const file = () => {
    const f = cleanName(item.fileName, NAME_MAX);
    return f && !MACHINE_NAME.test(f) ? f : "";
  };
  switch (item.kind) {
    case "url":
    case "post":
      return (item.url ? cleanName(shortAddress(item.url), NAME_MAX) : "") || page();
    case "note":
      return noteName(item.note) || page();
    case "file":
    case "video":
      return file() || page();
    default:
      return page() || file();
  }
}

/** A first sentence long enough to be a name: its end is a stop before a space or the line's end. */
const SENTENCE = /^(.{12,}?)[.:;!?](?=\s|$)/u;

/**
 * A note's name: its first line, to the end of its first sentence ("Kerning notes: tighten…" is
 * "Kerning notes"), so it reads as a title beside the words it names, not as their first lines.
 */
function noteName(note: string | undefined): string {
  const line = note?.trim().split(BREAK)[0] ?? "";
  return cleanName(SENTENCE.exec(line)?.[1] ?? line, NOTE_CHARS);
}

/**
 * An item's accessible name: its display name, cut to a name's length, else its kind and the day
 * it was added.
 */
export function itemLabel(item: Item): string {
  let label = cache.get(item);
  if (label === undefined) {
    label = compute(item);
    cache.set(item, label);
  }
  return label;
}

/** What a picture is by, for whoever hears it: only these are known by what they show. */
const SHOWN: Partial<Record<ItemKind, string>> = {
  image: "Picture",
  gif: "Picture",
  video: "Video",
};

/** Whose words a description is, for whoever hears it: at its end, and of the person's own nothing. */
function byWhom(d: ItemDescription): string {
  if (d.origin === "user") return "";
  const who =
    d.origin === "auto"
      ? "this Mac"
      : d.origin === "sender"
        ? "the sender"
        : appCalled(d.madeBy.clientName ?? "");
  return `, described by ${who}`;
}

/** The words with who wrote them, which takes the place of the period at their end. */
const said = (words: string, by: string): string =>
  by ? `${words.replace(/[\s.。]+$/u, "")}${by}` : words;

/**
 * The name a screen reader says, and the rest of what the picture shows. A picture or a video without
 * a title of its own goes by its description, said to be of the picture ("Picture: A round…"), so that
 * nobody takes an agent's words for a title: that tells more than the name of its page or its file,
 * which is what it goes by on the screen. An agent's words end with whose they are, in the name or in
 * the rest, whichever comes last; `alone`: only the name is heard.
 */
export function spoken(item: Item, alone = false): { name: string; rest: string } {
  const words = item.description ? cleanUntrustedText(item.description.words, NAME_MAX) : "";
  if (!item.description || !words) return { name: itemLabel(item), rest: "" };
  const by = byWhom(item.description);
  const kind = SHOWN[item.kind];
  if (!kind || cleanName(item.title)) return { name: itemLabel(item), rest: said(words, by) };
  const points = Array.from(words);
  if (points.length <= LABEL_MAX) return { name: `${kind}: ${said(words, by)}`, rest: "" };
  // To the end of a word; without one, as many letters as a name has.
  const space = points.slice(0, LABEL_MAX + 1).lastIndexOf(" ");
  const end = space > 0 ? space : LABEL_MAX;
  return {
    name: `${kind}: ${points.slice(0, end).join("")}…${alone ? by : ""}`,
    rest: said(points.slice(end).join("").trim(), by),
  };
}

/** The name where nothing is said after it. */
export const spokenLabel = (item: Item): string => spoken(item, true).name;

function compute(item: Item): string {
  const name = cleanName(itemName(item));
  if (name) return name;
  const added = new Date(item.addedAt);
  const kind = KINDS[item.kind] ?? "Item";
  return Number.isNaN(added.getTime()) ? kind : `${kind}, added ${dateFormat.format(added)}`;
}
