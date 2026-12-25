// The words of the facts at the Inspector's foot: kind, size, length, when it was added, its file.
// The type and the file name are untrusted text: cleaned and capped like any name.
import type { Item } from "@squurl/api/types";
import { cleanName } from "./labels.ts";

/** What each kind is called. */
export const KIND_WORD: Record<Item["kind"], string> = {
  image: "Image",
  gif: "Animated image",
  video: "Video",
  url: "Link",
  post: "Post",
  note: "Note",
  file: "File",
};

/** A type's usual short name, where its subtype alone reads badly. */
const TYPE: Record<string, string> = {
  "image/jpeg": "JPEG",
  "image/svg+xml": "SVG",
  "image/vnd.microsoft.icon": "ICO",
  "video/quicktime": "MOV",
  "video/x-matroska": "MKV",
  "text/plain": "Text",
  "text/markdown": "Markdown",
};

/**
 * The file's type in a word: "PNG" from image/png, else from the file name's extension. The
 * generic `application/octet-stream` says nothing, so it reads as no type: "MKV" from the name.
 */
export function typeWord(item: Pick<Item, "mime" | "fileName">): string {
  const mime = item.mime?.trim().toLowerCase();
  if (mime && mime.split(";")[0]?.trim() !== "application/octet-stream") {
    const known = TYPE[mime.split(";")[0] ?? ""];
    if (known) return known;
    const sub = /^[a-z0-9.+-]+\/(?:x-|vnd\.)?([a-z0-9.-]+)/.exec(mime)?.[1];
    if (sub) return cleanName(sub.toUpperCase(), 12);
  }
  const ext = /\.([A-Za-z0-9]{1,8})$/.exec(item.fileName ?? "")?.[1];
  return ext ? ext.toUpperCase() : "";
}

/** "Image · PNG": the item's kind, then its type when there is one. */
export function kindWords(item: Pick<Item, "kind" | "mime" | "fileName">): string {
  // A link's picture has a type, the link has none.
  const type = NO_FILE.has(item.kind) ? "" : typeWord(item);
  return type ? `${KIND_WORD[item.kind]} · ${type}` : KIND_WORD[item.kind];
}

const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** A byte count the way Finder gives it (1 KB is 1,000 bytes): "2.1 MB". */
export function byteWords(bytes: number): string {
  if (bytes < 1000) return bytes === 1 ? "1 byte" : `${bytes} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1000;
  let unit = 0;
  while (n >= 999.95 && unit < units.length - 1) {
    n /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? Math.round(n) : decimal.format(n)} ${units[unit]}`;
}

/** The kinds whose width and height are their own pixels (lane IN1). A link's and a post's are
 * their preview's, a file's are its preview's (a PDF's first page, in points), and a note has
 * none. */
const PIXELS: ReadonlySet<Item["kind"]> = new Set(["image", "gif", "video"]);
/** The kinds with no file of their own: no byte size either. */
const NO_FILE: ReadonlySet<Item["kind"]> = new Set(["url", "post", "note"]);

/**
 * What the item is, each fact on its own: "Image", "PNG", "1600 × 2000", "0:12", "2.1 MB", so a
 * line of them breaks between two facts and never inside one. A link, a post and a note have
 * neither pixels nor bytes of their own, and what is not the item's is left out.
 */
export function factWords(item: Item): string[] {
  const facts = kindWords(item).split(" · ");
  if (PIXELS.has(item.kind) && item.width > 0 && item.height > 0)
    facts.push(`${item.width} × ${item.height}`);
  if (hasLength(item)) facts.push(lengthWords(item.duration ?? 0));
  if (!NO_FILE.has(item.kind) && item.byteSize !== undefined) facts.push(byteWords(item.byteSize));
  return facts;
}

/** A length in seconds as a clock: "0:12", "4:05", "1:02:03". */
export function lengthWords(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Whether the item plays: a video, or an animated item with a length. */
export function hasLength(item: Pick<Item, "kind" | "duration">): boolean {
  return (item.kind === "video" || item.kind === "gif") && (item.duration ?? 0) > 0;
}

const added = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** When the item was added, in the person's own locale and time zone; empty when unreadable. */
export function addedWords(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : added.format(d);
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

/** "Added Oct 2, 2026 at 4:44 PM", the same day and time as a line; empty when unreadable. */
export function addedLine(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : `Added ${day.format(d)} at ${time.format(d)}`;
}

const longDay = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });

/**
 * "From March 12, 2016": when what was saved was made, where that is known and another day than the
 * one it was added on. Empty otherwise.
 */
export function fromLine(item: Pick<Item, "capturedAt" | "addedAt">): string {
  const made = new Date(item.capturedAt ?? "");
  if (Number.isNaN(made.getTime())) return "";
  return made.toDateString() === new Date(item.addedAt).toDateString()
    ? ""
    : `From ${longDay.format(made)}`;
}

/** The file's name, cleaned, whole up to the schema's 255 characters. */
export function fileWords(item: Pick<Item, "fileName">): string {
  return cleanName(item.fileName, 255);
}

export const isSvg = (item: Item): boolean => item.mime === "image/svg+xml";

/** An SVG that is not drawn (yet): the core gives a color with the first picture of one, and the file
 * itself is never shown. It stands as a file does. */
export const isUndrawn = (item: Item): boolean => isSvg(item) && item.color === undefined;
