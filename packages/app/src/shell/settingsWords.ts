// What Settings says, kept apart from messages.ts, whose words the first screen loads.
import { ACTIVITY_KEEP_DAYS, TRASH_DAYS_BEFORE_DELETION as TRASH_DAYS } from "@squurl/api/limits";
import { cleanUntrustedText } from "@squurl/ui";
import { byteWords } from "./details.ts";
import { tagName } from "./labels.ts";
import { FSI, PDI, plural } from "./messages.ts";
import { VERSION_MAX } from "./partWords.ts";

/** Settings → General, "Backups and history" (round 16, R16-3): the days are the contract's, not settings. */
export const TRASH_KEPT_LINE = `Deleted ${TRASH_DAYS} days after they were moved there.`;

export const ACTIVITY_KEPT_LINE = `Kept for ${ACTIVITY_KEEP_DAYS} days on the Activity page, for review and undo.`;

/**
 * Settings → General, the line under "Size": what the library holds, then where the bytes are.
 * The Inbox's count is left out while it is not known (the rail shows none then either).
 */
export function libraryContents(items: number, inbox: number | null): string {
  const held =
    inbox === null
      ? plural(items, "item")
      : `${plural(items, "item")}, ${inbox.toLocaleString("en-US")} in the Inbox`;
  return `${held} · originals and previews`;
}

/**
 * Settings → About: "Version 1.0.0 (214) · Squurl is free and stays on this Mac", the build when known.
 * Both are text from outside: cleaned and isolated (FSI ... PDI) so they cannot break or reorder
 * the line. Null when no version is left to show.
 */
export function aboutVersion(version: string, build?: string): string | null {
  const v = cleanUntrustedText(version, VERSION_MAX);
  if (!v) return null;
  const b = build ? cleanUntrustedText(build, VERSION_MAX) : "";
  return `Version ${FSI}${v}${PDI}${b ? ` (${FSI}${b}${PDI})` : ""} · Squurl is free and stays on this Mac`;
}

// Settings → Tags (round 16, R16-2). A tag's name inside a sentence is cleaned and isolated
// (FSI ... PDI), as `deleteForeverTitle`, so its letters cannot reorder the sentence.
const quoted = (text: string) => `“\u2068${cleanUntrustedText(text)}\u2069”`;

// A tag's name is shown through `tagName`, as everywhere else a tag is named.
const quotedTag = (name: string) => `“\u2068${tagName({ name })}\u2069”`;

/** The bar's count: "412 tags"; while finding, "4 of 412". */
export function tagsCount(total: number, found?: number): string {
  if (found === undefined) return plural(total, "tag");
  return `${found.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;
}

/** A row's count: "212 items", "1 item". */
export const tagSaves = (n: number): string => plural(n, "item");

/** The trash can's tip: "Delete “blue” · 164 items lose it". */
export function tagDeleteTip(name: string, saves: number): string {
  const lose = saves === 1 ? `${tagSaves(saves)} loses it` : `${tagSaves(saves)} lose it`;
  return `Delete ${quotedTag(name)} · ${lose}`;
}

/** The toast after a delete, with Undo: "Deleted “blue” from 164 items". */
export const tagDeleted = (name: string, saves: number): string =>
  `Deleted ${quotedTag(name)} from ${tagSaves(saves)}`;

/** Under the rename field: another tag has the name (or one that looks the same). */
export const tagNameTaken = (taken: string, was: string): string =>
  `There is already a tag named ${quotedTag(taken)}. Choose another name, or press Escape to keep ${quotedTag(was)}.`;

/** Under the rename field: nothing typed. */
export const tagNameEmpty = (was: string): string =>
  `A tag needs a name. Press Escape to keep ${quotedTag(was)}.`;

/** In place of the list when finding matches nothing. */
export const tagsNoMatch = (query: string): string => `No tag matches ${quoted(query)}.`;

/** The page's notice for a refusal other than a name in use, as "Could not undo: <message>". */
export const tagRefused = (verb: "rename" | "delete", name: string, why: string): string =>
  `Could not ${verb} ${quotedTag(name)}: ${cleanUntrustedText(why, 200)}`;

/** The licenses page, when its list cannot be read. */
export const LICENSES_REFUSED = "Could not read the licenses.";

const LICENSE_NAMES: Readonly<Record<string, string>> = {
  MIT: "MIT License",
  "Apache-2.0": "Apache License 2.0",
  ISC: "ISC License",
};

/** An SPDX id as a person reads it ("MIT License"); any other id is shown as it is, cleaned. */
export function licenseName(spdx: string): string {
  return Object.hasOwn(LICENSE_NAMES, spdx)
    ? (LICENSE_NAMES[spdx] as string)
    : cleanUntrustedText(spdx, 64);
}

/** Under the licenses box: the file's count, and where the list comes from. */
export function licensesCount(n: number): string {
  return `${n} ${n === 1 ? "library" : "libraries"}. The list is made from the app’s own build.`;
}

/** What About has read, for Copy details: only the fields that go into the text are named. */
export interface DetailsFacts {
  app: { version: string; build?: string | undefined } | null | undefined;
  /** The host's macOS version ("26.7"); absent, the line is left out. */
  macOS?: string | undefined;
  library:
    | {
        apiVersion: string;
        itemCount: number;
        collectionCount: number;
        tagCount: number;
      }
    | null
    | undefined;
  storage: { bytes?: number | undefined } | null | undefined;
}

/**
 * The text "Copy Details" puts on the clipboard: one fact per line, in this order, and nothing
 * that says who the person is (no path, no library name, no client, no address, no id). A line
 * whose fact is unknown is left out. Everything taken from outside is cleaned first.
 */
export function detailsText(facts: DetailsFacts): string {
  const lines: string[] = [];
  const version = facts.app ? cleanUntrustedText(facts.app.version, VERSION_MAX) : "";
  if (facts.app && version) {
    const build = facts.app.build ? cleanUntrustedText(facts.app.build, VERSION_MAX) : "";
    lines.push(`Squurl ${version}${build ? ` (${build})` : ""}`);
  }
  const mac = facts.macOS ? cleanUntrustedText(facts.macOS, VERSION_MAX) : "";
  if (mac) lines.push(`macOS ${mac}`);
  const library = facts.library;
  if (library) {
    const api = cleanUntrustedText(library.apiVersion, VERSION_MAX);
    if (api) lines.push(`Core API ${api}`);
    lines.push(`Items: ${library.itemCount.toLocaleString("en-US")}`);
    lines.push(`Collections: ${library.collectionCount.toLocaleString("en-US")}`);
    lines.push(`Tags: ${library.tagCount.toLocaleString("en-US")}`);
  }
  const bytes = facts.storage?.bytes;
  if (bytes !== undefined) lines.push(`Library size: ${byteWords(bytes)}`);
  return lines.join("\n");
}

const KEPT_IN_TEXT = new Set([0x09, 0x0a]);

/**
 * A license's text as the page shows it: line breaks and tabs kept, every other control
 * character and every direction override or isolate dropped, so the text cannot be reordered
 * or hide anything. Shown as plain text, never markup.
 */
export function licenseText(text: string): string {
  let out = "";
  for (const ch of text.replace(/\r\n?/g, "\n")) {
    const c = ch.codePointAt(0) as number;
    const control = c < 0x20 || (c >= 0x7f && c <= 0x9f);
    const direction = (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
    if (
      (control && !KEPT_IN_TEXT.has(c)) ||
      direction ||
      c === 0x200e ||
      c === 0x200f ||
      c === 0x061c
    )
      continue;
    out += ch;
  }
  return out;
}
