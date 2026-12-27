// What the popup shows, independent of the page: one View for each last save and connection.
// The words are design round 12's (board R12-3, option A), with round 17's (board 1, option C):
// two rows, the capture, Show in Squurl, Open Squurl and the items waiting.
import { isPicture, type LastSave, plain, type Reading, type Session } from "./last-save.ts";
import type { SaveKind } from "./request.ts";
import type { Connection, FailReason } from "./state.ts";
import type { Extent } from "./whole-page.ts";

export type Action = "retry" | "copy" | "show" | "open" | "stop";

/** The tab the popup was opened over: a web page, or one Squurl cannot save (dims the rows). */
export type TabKind = "web" | "other";

export interface View {
  /** The header's status, with a filled dot (`on`) or a hollow one; none while unknown. */
  status: { text: string; on: boolean } | undefined;
  /** Empty when the state has no title (idle, a browser's own page). */
  title: string;
  lines: string[];
  steps: string[];
  /** "Save This Page", its switch and the two captures: shown, dimmed, or absent (not
   * connected). */
  rows: "on" | "off" | undefined;
  row: { name: string; detail: string; thumb?: string | undefined } | undefined;
  /** How much of a whole page is read, from 0 to 1. */
  progress?: number;
  actions: Action[];
  foot: string;
}

export const REASON_LINES = {
  site: "The site did not send it. It may need you to be signed in, or it may have moved.",
  address: "This address cannot be saved.",
  waiting: "Too many items are waiting. Open Squurl so it can add them.",
  time: "Squurl did not answer in time.",
  updateApp: "Update Squurl to use this.",
  updateExtension: "Update the Squurl extension to keep saving.",
  captureRefused: "The browser did not allow a picture of this page.",
  captureTooLarge: "This page is too large to capture.",
  pageLeft: "The tab showed something else before the end of the page. Nothing was saved.",
  pageMoved: "The page kept moving. Nothing was saved.",
  streams:
    "It only streams, so there is no file to save. Record it with ⌘⇧5 into a watched folder, and Squurl adds it.",
  fileTooLarge: "It is over 64 MB, more than Squurl fetches. Download it and drag it into Squurl.",
} as const;

/**
 * Every failure the extension tells apart, and what the popup says about it: one of the board's
 * reason lines, or "connect" for the three steps. A failure the board has no line for shows its
 * most general line, "time" (marked GENERAL).
 */
export const REASONS: Record<FailReason, keyof typeof REASON_LINES | "connect"> = {
  not_installed: "connect",
  not_paired: "connect",
  revoked: "connect",
  refused: "connect", // paused, denied or agent access off: turning the browser on is the fix
  spool_full: "waiting",
  unsupported_url: "address",
  url_too_long: "address",
  not_fetchable: "site",
  fetch_failed: "site",
  timeout: "time",
  app_not_running: "time", // GENERAL: the app quit while it was saving
  bad_reply: "time", // GENERAL: an answer that could not be read
  app_too_old: "updateApp", // the app lacks the command (UNKNOWN_COMMAND)
  extension_too_old: "updateExtension", // the app serves only newer extensions
  capture_refused: "captureRefused", // the browser gave no picture of the tab
  capture_too_large: "captureTooLarge", // over the contract's limit, even as JPEG
  page_left: "pageLeft",
  page_moved: "pageMoved",
  streams: "streams",
  not_media: "site",
  file_too_large: "fileTooLarge",
  unknown: "time", // GENERAL: any other error from Squurl
};

const STATUS: Record<Connection, View["status"]> = {
  connected: { text: "Connected", on: true },
  closed: { text: "Squurl is closed", on: false },
  away: { text: "The library is away", on: false },
  not_connected: { text: "Not connected", on: false },
  unknown: undefined,
};

const FOOT = "To save one image or link, right-click it.";
const IDLE = "Items go to your Inbox in Squurl, on this Mac.";
const OWN_PAGE = "This is one of the browser’s own pages. Squurl cannot save it.";
/** What the row says a save is of. */
const DETAIL: Record<SaveKind, string> = {
  image: "image",
  video: "video",
  link: "link",
  page: "page",
  capture: "picture of the page",
  whole: "picture of the page",
};
const NAME_MAX = 44;
const DETAIL_MAX = 40;

/** Shortens text in the middle to at most `max` characters (whole graphemes), with "…". */
export function shortenMiddle(text: string, max: number): string {
  const parts = Array.from(new Intl.Segmenter().segment(text), (s) => s.segment);
  if (parts.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${parts.slice(0, head).join("")}…${parts.slice(parts.length - tail).join("")}`;
}

function row(last: LastSave): View["row"] {
  const site = plain(last.site);
  const name = plain(last.name) || site;
  const what = DETAIL[last.kind];
  const detail = site === "" ? what : `${shortenMiddle(site, DETAIL_MAX)} · ${what}`;
  const shown = { name: shortenMiddle(name, NAME_MAX), detail };
  return (isPicture(last.kind) || last.kind === "page") && last.thumb !== undefined
    ? { ...shown, thumb: last.thumb }
    : shown;
}

function connect(status: View["status"]): View {
  return {
    status,
    title: "Connect to Squurl",
    lines: ["Squurl needs to let this browser save to it."],
    steps: ["Open Squurl.", "Choose Settings, then Browser.", "Turn on this browser."],
    rows: undefined,
    row: undefined,
    actions: [],
    foot: "No Squurl on this Mac? It is free at squurl.com.",
  };
}

function base(status: View["status"], title: string, lines: string[]): View {
  return { status, title, lines, steps: [], rows: "on", row: undefined, actions: [], foot: FOOT };
}

function noun(kind: Exclude<SaveKind, "capture" | "whole">): string {
  return `this ${kind}`;
}

/** "1 item waiting", "3 items waiting". */
export function waitingTitle(count: number): string {
  return count === 1 ? "1 item waiting" : `${count} items waiting`;
}

/** What a picture of a whole page leaves out; nothing where it holds all of it. */
function heldBy({ screens, only, wide }: Extent = {}): string[] {
  if (only === "window") {
    return ["This page does not scroll as one. The picture holds what the tab shows."];
  }
  const lines: string[] = [];
  if (only === "part") lines.push("The picture holds the part of the page that scrolls.");
  if (screens !== undefined) {
    const first = screens === 1 ? "screen" : `${screens} screens`;
    lines.push(`Saved the first ${first}. The page goes on.`);
  }
  if (wide) lines.push("The page is wider than the window. What is beside it was left out.");
  return lines;
}

function readingView(status: View["status"], { name, done, of, thumb }: Reading): View {
  return {
    ...base(status, "Capturing the whole page", ["The page scrolls while this runs."]),
    rows: "off",
    row: {
      name: shortenMiddle(plain(name), NAME_MAX),
      detail: done === 0 ? "" : `Screen ${done} of ${of}`,
      thumb,
    },
    progress: of === 0 ? 0 : done / of,
    actions: ["stop"],
  };
}

export function viewFor({
  last,
  connection = "unknown",
  waiting = 0,
  tab = "web",
  reading,
}: Session & { tab?: TabKind | undefined }): View {
  const status = STATUS[connection];
  if (reading !== undefined) return readingView(status, reading);
  if (connection === "not_connected") return connect(status);
  const away = connection === "away";
  const closed = connection === "closed" || away;
  const reachable = connection === "connected" || closed;
  if (tab === "other") return { ...base(status, "", [OWN_PAGE]), rows: "off" };
  // While Squurl is closed with nothing saved this session, the items waiting for it are counted.
  // A save just queued keeps its own result, "Saved for later", with Open Squurl (decisions 5, 8).
  if (closed && waiting > 0 && last === undefined) {
    return {
      ...base(status, waitingTitle(waiting), [
        away
          ? "Squurl’s library is away. They arrive in your Inbox when it is back."
          : "Squurl is closed. They arrive in your Inbox when it opens.",
      ]),
      actions: ["open"],
    };
  }
  if (last === undefined) return base(status, "", [IDLE]);
  // Show in Squurl needs the item the app saved; while Squurl is closed it can only be opened.
  const done: Action[] = closed ? ["open"] : last.item !== undefined ? ["show"] : [];
  const held = last.kind === "whole" ? heldBy(last.extent) : [];
  switch (last.phase) {
    case "saving":
      return {
        ...base(
          status,
          "Still saving…",
          isPicture(last.kind)
            ? []
            : [
                `Squurl is still fetching ${noun(last.kind)}. You can keep browsing; the icon shows a check when it is in.`,
              ],
        ),
        row: row(last),
      };
    case "saved":
      return isPicture(last.kind)
        ? {
            ...base(
              status,
              "Captured",
              last.kind === "whole"
                ? held.length > 0
                  ? held
                  : ["A picture of the whole page is in your Inbox."]
                : ["A picture of what the tab shows is in your Inbox."],
            ),
            row: row(last),
            actions: done,
          }
        : {
            ...base(status, "Saved", ["It is in your Inbox in Squurl."]),
            row: row(last),
            actions: done,
          };
    case "queued":
      return {
        ...base(status, "Saved for later", [
          // Kept also when Squurl is open, with no library or with no time to answer.
          away
            ? "Squurl’s library is away. It will add this when the library is back."
            : connection === "connected"
              ? "Squurl is open. It adds this to your Inbox by itself."
              : "Squurl is closed. It will add this the next time it opens.",
          ...held,
        ]),
        row: row(last),
        actions: ["open"],
      };
    case "failed": {
      const reason = REASONS[last.reason ?? "unknown"] ?? "time";
      // Not connected when it failed; once the browser is connected, Try again is the way on.
      if (reason === "connect" && !reachable) return connect(STATUS.not_connected);
      const line = REASON_LINES[reason === "connect" ? "time" : reason];
      return {
        ...base(
          status,
          isPicture(last.kind)
            ? "Could not capture this page"
            : `Could not save ${noun(last.kind)}`,
          [line],
        ),
        row: row(last),
        actions:
          last.reason === "streams" ? [] : last.address === "" ? ["retry"] : ["retry", "copy"],
      };
    }
  }
}
