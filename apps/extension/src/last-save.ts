// The last save, as the popup explains it. Kept in `chrome.storage.session`, which the browser
// empties when it closes: what was saved (its name, site and kind), how it went, when, and what
// Try again needs. Never the page's content, never a credential, never in local or sync storage.
import { type ClickInfo, cleanTitle, cleanUrl, type SaveKind } from "./request.ts";
import type { Connection, FailReason, State } from "./state.ts";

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
}

/**
 * The keys in `chrome.storage.session`. Its access level stays at the browser's default, trusted
 * contexts only (this extension's worker and popup), so no page or content script could read it.
 */
export const SESSION = { last: "lastSave", connection: "connection" } as const;

export interface Session {
  last: LastSave | undefined;
  connection: Connection | undefined;
}

/** Longest name or address kept, in code units; the popup shortens further for display. */
const KEEP = 2048;

/** Text from outside, made safe to show: no control or direction characters, one line. */
export function plain(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return (
    raw
      .slice(0, KEEP)
      .replace(/[\p{Cc}\p{Bidi_C}\u2028\u2029]/gu, " ")
      // Invisible characters that join nothing (zero-width space, word joiner, soft hyphen, BOM):
      // a name made of them would look empty. The zero-width joiners in emoji stay.
      .replace(/[\u00AD\u180E\u200B\u2060-\u2064\uFEFF]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
  );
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
  const raw = kind === "image" ? info.srcUrl : kind === "link" ? info.linkUrl : info.pageUrl;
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
    if (kind === "image") name = last === undefined ? url.hostname : decoded(last);
    else if (kind === "link") name = readable(url);
    else name = cleanTitle(tabTitle) ?? readable(url);
  } else {
    name = kind === "page" ? (cleanTitle(tabTitle) ?? address) : address;
  }
  return { name: plain(name), site, address };
}

/** How a finished save is remembered. */
export function outcome(state: State): { phase: Phase; reason?: FailReason } {
  switch (state.kind) {
    case "saved":
      return { phase: state.queued ? "queued" : "saved" };
    case "problem":
      return { phase: "failed", reason: state.reason };
    case "idle":
      return { phase: "failed", reason: "bad_reply" };
  }
}

const PHASES = new Set<string>(["saving", "saved", "queued", "failed"]);
const KINDS = new Set<string>(["image", "link", "page"]);
const CONNECTIONS = new Set<string>(["connected", "closed", "not_connected", "unknown"]);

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
  return {
    last: ok ? (last as LastSave) : undefined,
    connection: CONNECTIONS.has(String(connection)) ? (connection as Connection) : undefined,
  };
}
