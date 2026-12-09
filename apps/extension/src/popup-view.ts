// What the popup shows, independent of the page: one View for each last save and connection.
// The words are design round 12's (board R12-3, option A), one for one.
import { type LastSave, plain, type Session } from "./last-save.ts";
import type { SaveKind } from "./request.ts";
import type { Connection, FailReason } from "./state.ts";

export type Action = "retry" | "copy";

export interface View {
  /** The header's status, with a filled dot (`on`) or a hollow one; none while unknown. */
  status: { text: string; on: boolean } | undefined;
  title: string;
  lines: string[];
  steps: string[];
  row: { name: string; detail: string } | undefined;
  actions: Action[];
  foot: string;
}

export const REASON_LINES = {
  site: "The site didn’t send it. It may need you to be signed in, or it may have moved.",
  address: "This address can’t be saved.",
  waiting: "Too many saves are waiting. Open Squurl so it can add them.",
  time: "Squurl didn’t answer in time.",
  updateApp: "Update Squurl to use this.",
  updateExtension: "Update the Squurl extension to keep saving.",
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
  unknown: "time", // GENERAL: any other error from Squurl
};

const STATUS: Record<Connection, View["status"]> = {
  connected: { text: "Connected", on: true },
  closed: { text: "Squurl is closed", on: false },
  not_connected: { text: "Not connected", on: false },
  unknown: undefined,
};

const FOOT = "Right-click an image, a link or a page, then choose Save to Squurl.";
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
  const detail = site === "" ? last.kind : `${shortenMiddle(site, DETAIL_MAX)} · ${last.kind}`;
  return { name: shortenMiddle(name, NAME_MAX), detail };
}

function connect(status: View["status"]): View {
  return {
    status,
    title: "Connect to Squurl",
    lines: ["Squurl needs to let this browser save to it."],
    steps: ["Open Squurl.", "Choose Settings, then Browser.", "Turn on this browser."],
    row: undefined,
    actions: [],
    foot: "No Squurl on this Mac? It is free at squurl.com.",
  };
}

function base(status: View["status"], title: string, lines: string[]): View {
  return { status, title, lines, steps: [], row: undefined, actions: [], foot: FOOT };
}

function noun(kind: SaveKind): string {
  return `this ${kind}`;
}

export function viewFor({ last, connection = "unknown" }: Session): View {
  const status = STATUS[connection];
  if (connection === "not_connected") return connect(status);
  const reachable = connection === "connected" || connection === "closed";
  if (last === undefined) {
    return base(status, "Nothing saved yet", ["Saves go to your Inbox in Squurl, on this Mac."]);
  }
  switch (last.phase) {
    case "saving":
      return {
        ...base(status, "Still saving…", [
          `Squurl is still fetching ${noun(last.kind)}. You can keep browsing; the icon shows a check when it is in.`,
        ]),
        row: row(last),
      };
    case "saved":
      return { ...base(status, "Saved", ["It is in your Inbox in Squurl."]), row: row(last) };
    case "queued":
      return {
        ...base(status, "Saved for later", [
          "Squurl is closed. It will add this the next time it opens.",
        ]),
        row: row(last),
      };
    case "failed": {
      const reason = REASONS[last.reason ?? "unknown"] ?? "time";
      // Not connected when it failed; once the browser is connected, Try again is the way on.
      if (reason === "connect" && !reachable) return connect(STATUS.not_connected);
      const line = REASON_LINES[reason === "connect" ? "time" : reason];
      return {
        ...base(status, `Couldn’t save ${noun(last.kind)}`, [line]),
        row: row(last),
        actions: last.address === "" ? ["retry"] : ["retry", "copy"],
      };
    }
  }
}
