// What the shell says in toasts and the Trash's questions, kept apart so the wording is tested
// without a DOM.
import type { CommandName } from "@squurl/api/commands";
import { ACTIVITY_KEEP_DAYS, TRASH_DAYS_BEFORE_DELETION as TRASH_DAYS } from "@squurl/api/limits";
import type { ClientStamp } from "@squurl/api/types";
import { type AddReport, isAgentClient } from "@squurl/data";
import { changeWords, cleanUntrustedText, timeOfDay } from "@squurl/ui";
import { byteWords } from "./details.ts";
import { tagName } from "./labels.ts";

/** The most things a board holds (the contract's `BOARD_NODES_MAX`; messages.test.ts compares them). */
export const BOARD_THINGS_MOST = 5000;

export const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** What a collection's page shows: "16 items", or "3 of 16 items" while a search narrows it. */
export const itemsShown = (whole: number, found: number | null = null): string =>
  found === null ? plural(whole, "item") : `${found.toLocaleString()} of ${plural(whole, "item")}`;

/** What an error says, for the end of a sentence: "Could not add: …". */
export function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

/** What the core's reasons for refusing a change mean to the person who made it. */
const REFUSALS: Readonly<Record<string, string>> = {
  changed_since: "it was changed again since",
  depends_on_later: "something was added to it since",
  already_undone: "it is undone already",
  deleted_forever: "it was deleted forever",
  needs_deleted_item: "an item in it was deleted forever",
  needs_deleted_board: "the board was deleted forever",
  in_trash: "the board is in the Trash",
  stale_rev: "it is being changed somewhere else. Try again",
};

/** What does not fit on a board, by the core's `details.of`. */
function fullWords(of: unknown, limit: unknown): string {
  const most = (typeof limit === "number" ? limit : BOARD_THINGS_MOST).toLocaleString("en-US");
  if (of === "words")
    return `the texts on a board hold at most ${most} characters together, so some words have to go first`;
  if (of === "place") return "a board ends there";
  return `a board holds at most ${most} things`;
}

/** Why a change was refused, as the end of "Could not undo: …": the reason, or the core's words. */
export function refusalText(error: unknown): string {
  const e = error as {
    code?: string;
    error?: { details?: { reason?: unknown; of?: unknown; limit?: unknown } };
  } | null;
  const { reason, of, limit } = (e?.code === "CONFLICT" && e.error?.details) || {};
  if (reason === "board_full") return fullWords(of, limit);
  return (typeof reason === "string" ? REFUSALS[reason] : undefined) ?? errorText(error);
}

const REASONS: Record<AddReport["failed"][number]["reason"], [one: string, many: string]> = {
  too_large: ["it is larger than 20 MB", "they are larger than 20 MB"],
  unsupported: ["only images and videos can be added", "only images and videos can be added"],
  unreadable: ["the file could not be read", "the files could not be read"],
  refused: ["the library refused it", "the library refused them"],
};

/** The contract's limit on an address (`HttpUrl`). */
const ADDRESS_MAX = 4096;

/**
 * The one http or https address with a host that some pasted text is, trimmed (round 17, R17-2
 * b); null for anything else (two words, another scheme, more than 4,096 characters).
 */
export function addressIn(text: string | undefined): string | null {
  const t = (text ?? "").trim();
  if (t.length === 0 || t.length > ADDRESS_MAX || /\s/.test(t)) return null;
  if (!/^https?:\/\/[^/?#\\]/i.test(t)) return null;
  try {
    const url = new URL(t);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? t : null;
  } catch {
    return null;
  }
}

/** An address the core refused (the extension's line). */
export const ADDRESS_REFUSED = "This address cannot be saved.";

/**
 * What a search says when its `color:` value is no color (`unreadColor`): what it read, then what
 * works. The value is untrusted and cut.
 */
export function unreadColorText(value: string): string {
  return `“${cleanUntrustedText(value, 40)}” is not a color. Try a name like red, or six hex digits like 1E6FD9.`;
}

/**
 * What a paste or a drop added: "Added a link", "Added 3 links", "Added 3 items", and with a
 * collection "Added a link to Interiors", "Added 3 items to Interiors".
 */
export function addedTitle(files: number, links: number, collection?: string): string {
  const what =
    files === 0 && links === 1
      ? "a link"
      : files === 0
        ? plural(links, "link")
        : plural(files + links, "item");
  return collection ? `Added ${what} to ${collection}` : `Added ${what}`;
}

type Duplicate = AddReport["duplicates"][number];

/** Where a save already is, in the order its line comes: a save in the Trash is said there. */
const PLACES = ["in your library", "in the Trash", "hidden"] as const;
const placeOf = (d: Duplicate) => (d.trashed ? PLACES[1] : d.hidden ? PLACES[2] : PLACES[0]);

/**
 * The line for saves already in the library. In one place, one save is named ("Harbor poster is
 * already in the Trash"; a link is "This link") and several are counted ("2 items already in the
 * Trash"). In several places it is one line of numbers, library, Trash, hidden: "Already in
 * Squurl: 2 in your library, 1 in the Trash, 1 hidden". At most one line; none without duplicates.
 */
export function duplicateTitles(files: Duplicate[], links: Duplicate[]): string[] {
  const all = [...files.map((d) => ({ d, link: false })), ...links.map((d) => ({ d, link: true }))];
  const groups = PLACES.map((place) => ({
    place,
    group: all.filter((x) => placeOf(x.d) === place),
  })).filter((g) => g.group.length > 0);
  if (groups.length > 1) {
    const parts = groups.map(({ place, group }) => `${group.length.toLocaleString()} ${place}`);
    return [`Already in Squurl: ${parts.join(", ")}`];
  }
  const only = groups[0];
  const one = only?.group[0];
  if (!only || !one) return [];
  if (only.group.length > 1) return [`${plural(only.group.length, "item")} already ${only.place}`];
  return [`${one.link ? "This link" : one.d.name || "This item"} is already ${only.place}`];
}

/**
 * One message for every file that could not be added, with the reason when they share one. A
 * failure with no name (a promised file that never arrived, `withMissing`) is counted, never named.
 */
export function failureMessage(failed: AddReport["failed"]): string {
  const f = failed[0];
  const lead = `Could not add ${plural(failed.length, "file")}`;
  if (failed.length === 1 && f) {
    const why = f.reason === "refused" && f.message ? f.message : REASONS[f.reason][0];
    return `${f.name ? `Could not add ${f.name}` : lead}: ${why}`;
  }
  const reasons = new Set(failed.map((x) => x.reason));
  if (reasons.size === 1 && f) return `${lead}: ${REASONS[f.reason][1]}`;
  const counts = [...reasons].map((r) => {
    const n = failed.filter((x) => x.reason === r).length;
    const label = {
      too_large: "too large",
      unsupported: "not an image or video",
      unreadable: "unreadable",
      refused: "refused",
    }[r];
    return `${n.toLocaleString()} ${label}`;
  });
  return `${lead} (${counts.join(", ")})`;
}

/** The most items Copy, Share… and Show in Finder act on at once (the host commands' limit). */
export const AT_ONCE = 500;

/** Said when one of them left out the rest of a larger selection; null when it took them all. */
export const onlyFirst = (command: string, selected: number): string | null =>
  selected > AT_ONCE
    ? `${command} used the first ${AT_ONCE} of ${selected.toLocaleString()} selected items`
    : null;

// ------------------------------------------------------------------ Trash (board R11-1, A)

/** The line under the toolbar in the Trash (w1). The number is the contract's, never typed. */
export const TRASH_LINE = `Items in the Trash are deleted after ${TRASH_DAYS} days.`;
/** The same where boards wait there too. */
export const TRASH_BOARDS_LINE = `Items and boards in the Trash are deleted after ${TRASH_DAYS} days.`;
/** The empty Trash's line (w7). */
export const TRASH_EMPTY_TEXT = `Items you move to the Trash wait here for ${TRASH_DAYS} days.`;

const DAY_MS = 86_400_000;

/**
 * A trashed item's hover caption (w1): the whole 24-hour periods left before the core deletes it,
 * rounded up, and within the last 24 hours (or past due) "Less than a day left". Null when the
 * item carries no usable `trashedAt`.
 */
export function daysLeft(trashedAt: string | undefined, now: number): string | null {
  const at = trashedAt ? Date.parse(trashedAt) : Number.NaN;
  if (Number.isNaN(at)) return null;
  const left = at + TRASH_DAYS * DAY_MS - now;
  if (left < DAY_MS) return "Less than a day left";
  const days = Math.ceil(left / DAY_MS);
  return days === 1 ? "1 day left" : `${days.toLocaleString()} days left`;
}

/** The mark on a place of a board whose item is in the Trash: "In the Trash, 23 days left". */
export function boardDaysLeft(trashedAt: string | undefined, now: number): string | null {
  const left = daysLeft(trashedAt, now);
  return left && `In the Trash, ${left[0]?.toLowerCase()}${left.slice(1)}`;
}

/**
 * Board R13-2 w1: the first line of a trashed card's caption, when an agent or a command-line tool
 * moved it, by the name it had then. Null when the person, another kind of client or nobody known
 * moved it (items trashed before contract 0.16.0 carry no stamp): those show the days only.
 */
export function trashedByLine(by: ClientStamp | undefined): string | null {
  if (by?.clientKind === undefined || !isAgentClient({ kind: by.clientKind })) return null;
  return `${agentName(by.clientName ?? "")} moved this`;
}

/**
 * The Delete Forever question's title (w4): by count, and for one item its title in quotation
 * marks, shortened as the built dialogs shorten a name and isolated (FSI ... PDI) so its letters
 * cannot reorder the sentence around it.
 */
export function deleteForeverTitle(count: number, title?: string): string {
  if (count !== 1) return `Delete ${plural(count, "item")} forever?`;
  const shown = title ? cleanUntrustedText(title) : "";
  return shown ? `Delete “\u2068${shown}\u2069” forever?` : "Delete this item forever?";
}

export const DELETE_FOREVER_TEXT =
  "They leave your library and this Mac, and every collection they were in.";

/** The Empty Trash question's body (w5), with what the Trash holds. */
export function emptyTrashText(items: number, boards = 0): string {
  const all = [
    ...(items > 0 || boards === 0 ? [plural(items, "item")] : []),
    ...(boards > 0 ? [plural(boards, "board")] : []),
  ];
  return `All ${all.join(" and ")} in the Trash will be deleted forever, including any an app moved there.`;
}

export const CANNOT_UNDO = "This cannot be undone.";

/** The toast after a deletion forever (w9): it offers no Undo. */
export function deletedForever(items: number, boards = 0): string {
  if (boards === 0) return `Deleted ${plural(items, "item")} forever`;
  const both = items > 0 ? `${plural(items, "item")} and ` : "";
  return `Deleted ${both}${plural(boards, "board")} forever`;
}

/**
 * The toast after a deletion forever that stopped before its end. A large one goes in parts, so
 * some of it is gone: what the Trash still holds is said, or only that there is a rest.
 */
export function notAllDeleted(left?: { items: number; boards: number }): string {
  const what = "Not everything could be deleted";
  if (!left || left.items + left.boards === 0) return `${what}: the rest is still in the Trash`;
  const all = [
    ...(left.items > 0 ? [plural(left.items, "item")] : []),
    ...(left.boards > 0 ? [plural(left.boards, "board")] : []),
  ];
  const verb = left.items + left.boards === 1 ? "is" : "are";
  return `${what}: ${all.join(" and ")} ${verb} still in the Trash`;
}

// ------------------------------------------------- an agent at work (round 12, board 1, option A)

/** What an app's command is doing, said in the agent capsule ("Claude Desktop is tagging"). */
export type AgentVerb =
  | "adding"
  | "tagging"
  | "organizing"
  | "arranging"
  | "searching"
  | "looking"
  | "working";

/** The one table from a command to its verb; any command not in it is "working". */
const VERBS: Partial<Record<CommandName, AgentVerb>> = {
  "items.add": "adding",
  "sync.upsert": "adding",
  "tags.add": "tagging",
  "tags.remove": "tagging",
  "tags.rename": "tagging",
  "tags.update": "tagging",
  "tags.delete": "tagging",
  "collections.create": "organizing",
  "collections.update": "organizing",
  "collections.delete": "organizing",
  "collections.addItems": "organizing",
  "collections.removeItems": "organizing",
  "collections.reorder": "organizing",
  "items.hide": "organizing",
  "items.unhide": "organizing",
  "items.trash": "organizing",
  "items.restore": "organizing",
  "items.deleteForever": "organizing",
  "items.emptyTrash": "organizing",
  "items.update": "organizing",
  "boards.create": "arranging",
  "boards.update": "arranging",
  "boards.applyOps": "arranging",
  "boards.addItems": "arranging",
  "boards.arrange": "arranging",
  "boards.trash": "arranging",
  "boards.restore": "arranging",
  "items.query": "searching",
  "items.matches": "searching",
  "items.similar": "searching",
  "collections.list": "searching",
  "tags.list": "searching",
  "history.list": "searching",
  "boards.list": "searching",
  "items.get": "looking",
  "items.media": "looking",
  "items.imageText": "looking",
  "boards.get": "looking",
  "boards.picture": "looking",
};

export const agentVerb = (command: string): AgentVerb => VERBS[command as CommandName] ?? "working";

const FSI = String.fromCodePoint(0x2068);
const PDI = String.fromCodePoint(0x2069);

/**
 * An app's name as the Agents page shows it (cleaned, shortened, or a plain stand-in), isolated
 * (FSI ... PDI) so its letters cannot reorder the sentence around it.
 */
export const agentName = (name: string): string =>
  `${FSI}${cleanUntrustedText(name) || "Unnamed app"}${PDI}`;

/** One app's words in the agent capsule (w1) as its name and the rest, so that only the name is cut. */
export const agentIsVerb = (app: { name: string; command: string }): [string, string] => [
  agentName(app.name),
  ` is ${agentVerb(app.command)}`,
];

/** The agent capsule's words (w1, w3). */
export function agentsWorking(apps: readonly { name: string; command: string }[]): string {
  const one = apps[0];
  if (apps.length === 1 && one) return agentIsVerb(one).join("");
  return `${apps.length.toLocaleString()} apps are working`;
}

/** The agents button's tooltip while apps are connected and none is working (w4). */
export function agentsConnected(apps: readonly { name: string }[]): string {
  const one = apps[0];
  if (apps.length === 1 && one) return `${agentName(one.name)} is connected`;
  return `${apps.length.toLocaleString()} apps are connected`;
}

/** The agents button's tooltip while agents are paused (w5). */
export const AGENTS_PAUSED = "Agents are paused";

/** How long ago, as "Just now" says it (w6): "now", then whole minutes. */
export function agentAgo(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  return min < 1 ? "now" : `${min.toLocaleString()} min ago`;
}

/** A collection's dot in the rail (w7, w8): its name for a screen reader. */
export const collectionDot = (name: string, working: boolean): string =>
  working ? `${agentName(name)} is working here` : `Changed by ${agentName(name)}`;

/** Said once when a collection gains its dot. */
export const collectionChanged = (name: string, collection: string): string =>
  `${agentName(name)} changed ${FSI}${collection}${PDI}`;

/** How long ago, inside a sentence: "just now", "1 minute ago", whole minutes, then hours. */
export function addedAgo(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "just now";
  if (min === 1) return "1 minute ago";
  if (min < 60) return `${min.toLocaleString()} minutes ago`;
  const hours = Math.floor(min / 60);
  return hours === 1 ? "1 hour ago" : `${hours.toLocaleString()} hours ago`;
}

/** The line inside a collection an app added to (w9). */
export const collectionAdded = (name: string, items: number, ago: string): string =>
  `${agentName(name)} added ${plural(items, "item")} here ${ago}.`;

/** The same line while the "From" chip shows this session (round 14, w11): what it holds. */
export const collectionAddedThese = (name: string, items: number, ago: string): string =>
  items === 1
    ? `${agentName(name)} added this item ${ago}.`
    : `${agentName(name)} added these ${items} items ${ago}.`;

/** The "From" chip's tooltip (round 14, w11): "The 12 items Claude Desktop added at 2:20 PM". */
export const batchChipTip = (
  name: string,
  items: number,
  at: number,
  timeZone?: string,
  locale?: string,
): string =>
  `The ${items === 1 ? "item" : `${items} items`} ${agentName(name)} added at ${timeOfDay(at, timeZone, locale)}`;

/** The popover's foot (w6): shown because the contract keeps activity this long. */
export const ACTIVITY_KEPT = `Kept on this Mac for ${ACTIVITY_KEEP_DAYS} days`;

type Said = {
  command: string;
  summary?: string | undefined;
  /** A row of reads (a flag) or a history change that is one (its counts). */
  read?: boolean | { calls: number; items: number } | undefined;
};
/**
 * A row's words in "Just now": the words the Agents page's feed shows for the same activity (its
 * `changeWords`, with the history's summary once read), else those of the event itself. A read
 * with no sentence has no words, never "Changed your library".
 */
export const agentRowWords = (row: Said, change?: Said): string => {
  const said = change ?? row;
  return changeWords({
    command: said.command,
    summary: said.summary,
    read: said.read ? { calls: 1, items: 0 } : undefined,
  });
};

/** The reading note's first line (board R12-2, w9): the pictures to read since it appeared. */
export const readingTitle = (total: number): string => `Reading ${total.toLocaleString()} pictures`;
/** The reading note's second line: how many are read, and where. */
export const readingDone = (done: number): string =>
  `${done.toLocaleString()} done. On this Mac only; nothing is sent anywhere to do it.`;
/** Heard once when the reading note goes. */
export const READ_ALL = "Squurl has read your pictures";

/** Settings → General, "Keeping" (round 16, R16-3): the days are the contract's, not settings. */
export const TRASH_KEPT_LINE = `Deleted ${TRASH_DAYS} days after they were moved there.`;
export const ACTIVITY_KEPT_LINE = `Kept for ${ACTIVITY_KEEP_DAYS} days on the Agents and Activity pages, for review and undo.`;

/**
 * Settings → General, the line under "Size": what the library holds, then where the bytes are.
 * The Inbox's count is left out while it is not known (the rail shows none then either).
 */
export function libraryContents(items: number, inbox: number | null): string {
  const held =
    inbox === null
      ? plural(items, "item")
      : `${plural(items, "item")}, ${inbox.toLocaleString()} in the Inbox`;
  return `${held} · originals and previews`;
}

/** What `app.info` allows for a version or a build. */
const VERSION_MAX = 32;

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

// Settings → Tags (round 16, R16-2). A tag's name inside a sentence is cleaned and isolated
// (FSI ... PDI), as `deleteForeverTitle`, so its letters cannot reorder the sentence.
const quoted = (text: string) => `“\u2068${cleanUntrustedText(text)}\u2069”`;
// A tag's name is shown through `tagName`, as everywhere else a tag is named.
const quotedTag = (name: string) => `“\u2068${tagName({ name })}\u2069”`;

/** The bar's count: "412 tags"; while finding, "4 of 412". */
export function tagsCount(total: number, found?: number): string {
  if (found === undefined) return plural(total, "tag");
  return `${found.toLocaleString()} of ${total.toLocaleString()}`;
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
    lines.push(`Items: ${library.itemCount.toLocaleString()}`);
    lines.push(`Collections: ${library.collectionCount.toLocaleString()}`);
    lines.push(`Tags: ${library.tagCount.toLocaleString()}`);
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

/** The focused view's one line for a video the web view cannot play (lane FV1, decision 1). */
export const CANNOT_PLAY = "This video cannot be played here.";

/**
 * The words of the button under it, as the card's menu names its row (decision 2): the default
 * app's name once the host answers it, "Open in Default App" until then or when it has none, and
 * null when the host cannot open a file (in a browser), so there is no button.
 */
export function openFileWords(canOpen: boolean, app: string | null | undefined): string | null {
  if (!canOpen) return null;
  const name = app ? cleanUntrustedText(app, 120) : "";
  return name ? `Open in ${name}` : "Open in Default App";
}

// ------------------------------------------------------- a missing file (lane MF1)

/** What a command that needs the file says of one save whose file is missing, and of several. */
export const FILE_MISSING = "The file for this item is missing.";
/** The line under a missing file's name on its card (lane CD1). */
export const CARD_FILE_MISSING = "File missing";
export const FILES_MISSING = "The files for these items are missing.";
/** The sentence for `count` saves left out because their files are missing. */
export function missingWords(count: number): string {
  return count === 1 ? FILE_MISSING : FILES_MISSING;
}
/** The focused view's panel: MF0 puts the file back when the same file is added again. */
export const FILE_MISSING_PANEL = `${FILE_MISSING} Add the same file again to put it back.`;
/** The toast when a missing file is there again: added again (in place of the duplicate's) or
 * put back outside Squurl while it runs, so it says nothing of who put it there; and several. */
export const FILE_FOUND = "Found. The file for this item is back.";
export const FILES_FOUND = "Found. The files for these items are back.";
/** The sentence for `count` missing files that are there again. */
export function foundWords(count: number): string {
  return count === 1 ? FILE_FOUND : FILES_FOUND;
}
/** A card's accessible name, and the Inspector's File row, for a save whose file is missing. */
export const missingLabel = (name: string): string => `${name}, file missing`;
export const missingFileRow = (fileName: string): string => `${fileName} · missing`;
