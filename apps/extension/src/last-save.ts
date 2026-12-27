// The last save, as the popup explains it. Kept in `chrome.storage.session`, which the browser
// empties when it closes: what was saved (its name, site and kind), how it went, when, and what
// Try again needs. Of the page's content only the small copy of a picture that was sent, never a
// credential, and nothing of it in storage that stays.

import { removeInvisible } from "@squurl/api/invisible";
import { validThumb } from "./capture.ts";
import {
  type Chosen,
  type ClickInfo,
  chosenFrom,
  cleanTitle,
  cleanUrl,
  type SaveKind,
} from "./request.ts";
import { type Connection, type FailReason, ITEM_ID_PATTERN, type State } from "./state.ts";
import type { Extent } from "./whole-page.ts";

export type Phase = "saving" | "saved" | "queued" | "failed";

export interface LastSave {
  id: string;
  phase: Phase;
  kind: SaveKind;
  /** Shown as text only. */
  name: string;
  /** The host of the page it was found on (or of its own address); shown as text only. */
  site: string;
  /** What Copy address copies: the address that was saved, or "" if there was none. */
  address: string;
  reason?: FailReason;
  /** When the save started, in milliseconds since 1970. */
  at: number;
  /** What Try again sends again: the click's addresses and the tab's title. */
  retry: { info: ClickInfo; title?: string };
  /** The item the app saved it as (an `added` or `duplicate` outcome): what Show in Squurl shows. */
  item?: string;
  /** The small picture of a capture or of a page saved with one, a JPEG `data:` URL made from the
   * bytes that were sent. */
  thumb?: string;
  /** How much of the page a `whole` holds, where that is not simply all of it. */
  extent?: Extent;
  /** Of `pictures`: what became of each, and those that Try Again sends. */
  chosen?: ChosenSave;
  /** Saved from an incognito window: nothing of it outlives the last of those (`isOver`). */
  incognito?: true;
}

/** What became of one of the chosen pictures, as one letter each in `ChosenSave.marks`. */
export const MARK = {
  waiting: ".",
  saved: "s",
  there: "d",
  queued: "q",
  failed: "f",
} as const;

export interface Failed extends Chosen {
  reason: FailReason;
}

/** The pictures of one page that were saved together. */
export interface ChosenSave {
  /** What they are called: videos among them make them items. */
  what: "picture" | "video" | "item";
  /** One letter of `MARK` for each, in the order they were sent. */
  marks: string;
  /** Those that failed, in their order, and why each did. */
  again: Failed[];
  /** The person pressed Stop before all were sent. */
  stopped?: true;
}

export function whatOf(chosen: Chosen[]): ChosenSave["what"] {
  const videos = chosen.filter((one) => one.kind === "video").length;
  return videos === 0 ? "picture" : videos === chosen.length ? "video" : "item";
}

const markOf = (state: State | undefined): string => {
  if (state === undefined) return MARK.waiting;
  if (state.kind !== "saved") return MARK.failed;
  return state.queued ? MARK.queued : state.there === true ? MARK.there : MARK.saved;
};

export const marksOf = (states: (State | undefined)[]): string => states.map(markOf).join("");

/**
 * The record of pictures that were sent, and what the toolbar button shows for them: a problem as
 * soon as one of them failed.
 */
export function finishedPictures(
  record: LastSave,
  chosen: Chosen[],
  states: (State | undefined)[],
): { last: LastSave; state: State } {
  const problem = states.find((state) => state?.kind === "problem");
  const kept = states.filter((state) => state?.kind === "saved");
  // One that is new comes before one that was there.
  const shown = kept.find((state) => state.item !== undefined && state.there !== true) ?? kept[0];
  const last: LastSave = {
    ...record,
    phase: kept.length === 0 ? "failed" : kept.some((state) => !state.queued) ? "saved" : "queued",
    chosen: {
      what: whatOf(chosen),
      marks: marksOf(states),
      again: chosen.flatMap((one, index) => {
        const state = states[index];
        return state?.kind === "problem" ? [{ ...one, reason: state.reason }] : [];
      }),
      ...(states.includes(undefined) && { stopped: true }),
    },
    ...(problem?.kind === "problem" && { reason: problem.reason }),
    ...(shown?.item !== undefined && { item: shown.item }),
  };
  return { last, state: problem ?? shown ?? { kind: "idle" } };
}

/** Whether a save from an incognito window has none of them left, and so is to be forgotten. */
export function isOver(last: LastSave | undefined, open: { incognito: boolean }[]): boolean {
  return last?.incognito === true && !open.some((window) => window.incognito);
}

/**
 * The keys in `chrome.storage.session`. Its access level stays at the browser's default, trusted
 * contexts only (this extension's worker and popup), so no page or content script could read it.
 */
export const SESSION = {
  last: "lastSave",
  connection: "connection",
  waiting: "waiting",
  reading: "reading",
} as const;

/** A page that is being read from top to bottom: how far that is, and the top of its picture. */
export interface Reading {
  /** The page's title, shown as text only. */
  name: string;
  done: number;
  of: number;
  thumb?: string;
}

export interface Session {
  last: LastSave | undefined;
  connection: Connection | undefined;
  /** Saves waiting in the Inbox spool for the app, as the last status counted them. */
  waiting?: number | undefined;
  reading?: Reading | undefined;
}

/** Longest name or address kept, in code units; the popup shortens further for display. */
const KEEP = 2048;

/**
 * Text from outside, made safe to show on one line: line breaks and tabs become spaces, then the
 * characters nobody can see go by the one rule (`@squurl/api/invisible`: controls, direction
 * marks and overrides, zero-width spaces, soft hyphens), then runs of white space become one.
 */
export function plain(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return removeInvisible(raw.slice(0, KEEP).replace(/[\t\n\v\f\r\u0085\u2028\u2029]/gu, " "))
    .replace(/\s+/gu, " ")
    .trim();
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** An address without its scheme, as a person reads it: `journal.example.org/harbor`. */
function readable(url: URL): string {
  return `${url.host}${url.pathname === "/" ? "" : url.pathname}${url.search}`;
}

/** The name, site and address the popup shows for a save. */
export function describeTarget(
  kind: SaveKind,
  info: ClickInfo,
  tabTitle: unknown,
): { name: string; site: string; address: string } {
  const media = kind === "image" || kind === "video";
  const raw = media ? info.srcUrl : kind === "link" ? info.linkUrl : info.pageUrl;
  const target = cleanUrl(raw);
  const page = cleanUrl(info.pageUrl);
  const url = "url" in target ? new URL(target.url) : undefined;
  const pageUrl = "url" in page ? new URL(page.url) : undefined;
  const site = plain(pageUrl?.hostname ?? url?.hostname ?? "");
  const address = url?.href ?? (typeof raw === "string" ? raw.slice(0, KEEP) : "");
  let name = "";
  if (url !== undefined) {
    const last = url.pathname
      .split("/")
      .filter((s) => s !== "")
      .pop();
    if (media) name = last === undefined ? url.hostname : decoded(last);
    else if (kind === "link") name = readable(url);
    else name = cleanTitle(tabTitle) ?? readable(url);
  } else {
    // A stream's own address is the page's business and says nothing to a person.
    const named = kind !== "image" && kind !== "link";
    name = named ? (cleanTitle(tabTitle) ?? address) : address;
  }
  return { name: plain(name), site, address };
}

/** A picture of a page, of what the tab shows or of all of it. */
export const isPicture = (kind: SaveKind): kind is "capture" | "whole" =>
  kind === "capture" || kind === "whole";

/** How a finished save is remembered. */
export function outcome(state: State): { phase: Phase; reason?: FailReason; item?: string } {
  switch (state.kind) {
    case "saved":
      if (state.queued) return { phase: "queued" };
      return state.item === undefined ? { phase: "saved" } : { phase: "saved", item: state.item };
    case "problem":
      return { phase: "failed", reason: state.reason };
    case "idle":
      return { phase: "failed", reason: "bad_reply" };
  }
}

/**
 * The record of a finished save. A page's small picture stays only where its link has that picture,
 * or while the save waits for the app. (An Inbox that is full to within one picture takes the page
 * alone, and the reply does not say so: then the picture shown here is one that did not go along.)
 * A page that was not saved has none, nor does one saved by an app too old for pictures, or as a
 * link that kept an earlier one. Pictures that were on their way when the browser stopped the worker
 * keep what is known of them.
 */
export function finished(record: LastSave, state: State): LastSave {
  const { chosen } = record;
  if (chosen !== undefined && /[sdq]/.test(chosen.marks)) {
    const phase = /[sd]/.test(chosen.marks) ? "saved" : "queued";
    return { ...record, phase, chosen: { ...chosen, stopped: true } };
  }
  const last: LastSave = { ...record, ...outcome(state) };
  const pictured = state.kind === "saved" && (state.queued || state.picture === true);
  if (last.kind === "page" && !pictured) delete last.thumb;
  return last;
}

const PHASES = new Set<string>(["saving", "saved", "queued", "failed"]);
const KINDS = new Set<string>(["image", "video", "link", "page", "capture", "whole", "pictures"]);
const CONNECTIONS = new Set<string>(["connected", "closed", "away", "not_connected", "unknown"]);

const count = (raw: unknown): raw is number =>
  typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0;

function readExtent(raw: unknown): Extent | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { screens, only, wide } = raw as Record<string, unknown>;
  return {
    ...(count(screens) && screens > 0 && { screens }),
    ...((only === "part" || only === "window") && { only }),
    ...(wide === true && { wide }),
  };
}

/** The failed ones are cleaned again when they are sent; here only their form counts. */
function readChosen(raw: unknown): ChosenSave | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { what, marks, again, stopped } = raw as Record<string, unknown>;
  if (what !== "picture" && what !== "video" && what !== "item") return undefined;
  if (typeof marks !== "string" || !/^[.sdqf]+$/.test(marks)) return undefined;
  return {
    what,
    marks,
    again: (Array.isArray(again) ? again : []).flatMap((one) =>
      chosenFrom([one]).map((clean) => ({ ...clean, reason: (one as Failed).reason })),
    ),
    ...(stopped === true && { stopped }),
  };
}

function readReading(raw: unknown): Reading | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { name, done, of, thumb } = raw as Record<string, unknown>;
  if (typeof name !== "string" || !count(done) || !count(of)) return undefined;
  const picture = validThumb(thumb);
  return { name, done, of, ...(picture !== undefined && { thumb: picture }) };
}

/** Reads what storage gave back; anything malformed counts as nothing. */
export function readSession(items: Record<string, unknown>): Session {
  const last = items[SESSION.last] as Partial<LastSave> | undefined;
  const connection = items[SESSION.connection];
  const ok =
    typeof last === "object" &&
    last !== null &&
    typeof last.id === "string" &&
    PHASES.has(String(last.phase)) &&
    KINDS.has(String(last.kind)) &&
    typeof last.at === "number";
  const waiting = items[SESSION.waiting];
  let kept: LastSave | undefined;
  if (ok) {
    // What Show in Squurl and the small picture use is checked again; anything else is dropped.
    const { item, thumb, extent, chosen, ...rest } = last as LastSave;
    kept = rest;
    const held = readExtent(extent);
    if (held !== undefined) kept.extent = held;
    if (typeof item === "string" && ITEM_ID_PATTERN.test(item)) kept.item = item;
    const picture = validThumb(thumb);
    if (picture !== undefined) kept.thumb = picture;
    const pictures = readChosen(chosen);
    if (pictures !== undefined) kept.chosen = pictures;
    else if (kept.kind === "pictures") kept = undefined;
  }
  return {
    last: kept,
    connection: CONNECTIONS.has(String(connection)) ? (connection as Connection) : undefined,
    waiting: count(waiting) ? waiting : undefined,
    reading: readReading(items[SESSION.reading]),
  };
}
