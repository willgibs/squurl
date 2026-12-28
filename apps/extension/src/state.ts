// Turns what the native host says (or fails to say) into what the toolbar button shows.
// Host replies are untrusted input: they are validated before use, and no text from a reply
// is ever shown or acted on; every string the user sees is in TITLES below.
import type { ErrorCode } from "@squurl/api/types";
import { type Place, placedBy } from "./after-save.ts";

/** Why something went wrong. Never shown as such; it picks one of the titles below. */
export type FailReason =
  | "not_installed"
  | "not_paired"
  | "revoked"
  | "spool_full"
  | "unsupported_url"
  | "url_too_long"
  | "not_fetchable"
  | "fetch_failed"
  | "refused"
  | "app_not_running"
  | "timeout"
  | "bad_reply"
  | "app_too_old"
  | "extension_too_old"
  | "capture_refused" // the browser gave no picture of the tab
  | "capture_too_large" // the picture is over the contract's limit, even as JPEG
  | "page_left" // the tab showed something else before its page was read to the end
  | "page_moved" // the page never stood still for a picture of all of it
  | "streams" // a video with no file to fetch
  | "not_media" // the address holds no picture and no video
  | "file_too_large" // more than the app fetches
  | "unknown";

/**
 * At rest there is nothing to show, whether the app is open or closed (a save works either way).
 * A save shows a brief check mark; only a problem keeps a badge.
 */
export type State =
  | { kind: "idle" }
  | {
      kind: "saved";
      queued: boolean;
      /** With queued: the app is open, and its library is away. */
      away?: boolean;
      item?: string | undefined;
      /** It was in the library already. */
      there?: true;
      /** The collection this save put it in; the Inbox while absent. */
      place?: Place;
      /** With `there`: the collections it is in. */
      in?: string[];
      /** The note it has. */
      note?: string;
      /** With `there`: it is in the Trash, or hidden. */
      putAway?: "trash" | "hidden";
      /** The app put the picture that came with the page on its link. */
      picture?: true;
    }
  | { kind: "problem"; reason: FailReason };

export interface Badge {
  text: string;
  title: string;
}

/** The badge's texts: a save went in, a save has no answer yet, a problem. */
export const CHECK = "✓";
export const SAVING = "…";
export const PROBLEM = "!";

/** The badge is ink with white text (design round 12; `--sq-ref-grey-900` in packages/tokens). */
export const BADGE_COLOR = "#161616";
export const BADGE_TEXT_COLOR = "#FFFFFF";

/** Every string the user can see. Wording is the owner's call; keep it all here. */
export const TITLES = {
  idle: "Squurl",
  saved: "Saved to Squurl",
  queued: "Saved. Squurl will add it as soon as it can.",
  away: "Saved. Squurl will add it when its library is back.",
  saving: "Still saving…",
  reading: "Capturing the whole page",
  notInstalled: "Squurl is not installed, or has not been opened yet",
  notPaired: "Turn on the browser extension in Squurl Settings.",
  inboxFull: "Could not save. Open Squurl and try again.",
  unsaveable: "Could not save this address.",
  streams: "This video only streams, so there is no file to save.",
  failed: "Could not save. Try again.",
} as const;

const PROBLEM_TITLES: Record<FailReason, string> = {
  not_installed: TITLES.notInstalled,
  not_paired: TITLES.notPaired,
  revoked: TITLES.notPaired,
  spool_full: TITLES.inboxFull,
  unsupported_url: TITLES.unsaveable,
  url_too_long: TITLES.unsaveable,
  not_fetchable: TITLES.unsaveable,
  fetch_failed: TITLES.failed,
  refused: TITLES.failed,
  app_not_running: TITLES.failed,
  timeout: TITLES.failed,
  bad_reply: TITLES.failed,
  app_too_old: TITLES.failed,
  extension_too_old: TITLES.failed,
  capture_refused: TITLES.failed,
  capture_too_large: TITLES.failed,
  page_left: TITLES.failed,
  page_moved: TITLES.failed,
  streams: TITLES.streams,
  not_media: TITLES.unsaveable,
  file_too_large: TITLES.unsaveable,
  unknown: TITLES.failed,
};

export function badgeFor(state: State): Badge {
  switch (state.kind) {
    case "idle":
      return { text: "", title: TITLES.idle };
    case "saved":
      return {
        text: CHECK,
        title: state.queued ? (state.away ? TITLES.away : TITLES.queued) : TITLES.saved,
      };
    case "problem":
      return { text: PROBLEM, title: PROBLEM_TITLES[state.reason] };
  }
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const problem = (reason: FailReason): State => ({ kind: "problem", reason });

/** `details.reason` values the host and core send that change what the user should do. */
const HOST_FAIL: Record<string, FailReason> = {
  not_paired: "not_paired",
  revoked: "revoked",
  spool_full: "spool_full",
  spool_unwritable: "spool_full",
  extension_too_old: "extension_too_old",
  not_media: "not_media",
  too_large: "file_too_large",
};

/**
 * Whether this browser can save to Squurl, as the popup's header says it: Connected, "Squurl is
 * closed" and "The library is away" (saves are kept for later), or Not connected. `unknown` when no
 * answer could be read.
 */
export type Connection = "connected" | "closed" | "away" | "not_connected" | "unknown";

/**
 * Whether the host's `why` says that the library is missing. One that is about to open at another
 * place (`moving`) is there again in a moment.
 */
const isAway = (why: unknown): boolean => typeof why === "string" && why !== "moving";

/** The connection after a status question (`{host:"status"}`). */
export function connectionFromStatus(reply: unknown): Connection {
  const state = stateFromStatus(reply);
  if (state.kind === "problem") return state.reason === "not_paired" ? "not_connected" : "unknown";
  if (!isObj(reply)) return "closed";
  // The app is open and its library is not: it is on a disk that is away, or not where it was.
  if (isAway(reply["why"])) return "away";
  return reply["app"] === "running" || reply["why"] === "moving" ? "connected" : "closed";
}

/**
 * How many saves wait in the Inbox spool for the app (`spooled`), or undefined when the reply has
 * no such count. The host counts every waiting entry, from any browser (native-host.md).
 */
export function waitingFromStatus(reply: unknown): number | undefined {
  if (!isObj(reply)) return undefined;
  const n = reply["spooled"];
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/** An item id as the contract writes it (`ItemID`): "itm_" and a ULID. */
export const ITEM_ID_PATTERN = /^itm_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** The connection when the status question failed (`fromError` in save.ts gives the state). */
export function connectionFromFailure(state: State): Connection {
  return state.kind === "problem" && state.reason === "not_installed" ? "not_connected" : "unknown";
}

/**
 * What a version of the app looks like: two or three numbers of one to four digits joined by dots,
 * written as people say it ("0.9", "1.0", "1.0.1"). The same rule is held by `Version` in the
 * site's release schema (apps/site/src/build/release.ts) and by `AppVersion.swift`.
 */
export const APP_VERSION_PATTERN = /^\d{1,4}(\.\d{1,4}){1,2}$/;

/**
 * The app's version from a status reply (`appVersion`), or undefined when the app is older than
 * the field or the value is not one: an unknown version, never an error.
 */
export function appVersionFromStatus(reply: unknown): string | undefined {
  if (!isObj(reply)) return undefined;
  const version = reply["appVersion"];
  return typeof version === "string" && APP_VERSION_PATTERN.test(version) ? version : undefined;
}

/** The state after a status question (`{host:"status"}`). */
export function stateFromStatus(reply: unknown): State {
  if (!isObj(reply) || reply["host"] !== "status" || typeof reply["paired"] !== "boolean") {
    return problem("bad_reply");
  }
  if (reply["app"] !== "running" && reply["app"] !== "closed") return problem("bad_reply");
  return reply["paired"] ? { kind: "idle" } : problem("not_paired");
}

/**
 * What each Core API error code means for a save; `mapped` is the HOST_FAIL reading of
 * `details.reason` and `retryable` the error's own flag. Keyed by the generated ErrorCode, so a
 * code added to the contract fails to compile here until it is mapped.
 */
const BY_CODE: Record<
  ErrorCode,
  (mapped: FailReason | undefined, retryable: boolean) => FailReason
> = {
  // A save is spooled when the app is closed, so APP_NOT_RUNNING means it was not saved:
  // the spool is full or unwritable, or the app quit mid-request (retryable).
  APP_NOT_RUNNING: (m) => (m === "spool_full" ? "spool_full" : "app_not_running"),
  // The app refuses the client itself: not_paired, revoked, paused, denied or agents_off.
  ACCESS_DENIED: (m) => (m === "not_paired" || m === "revoked" ? m : "refused"),
  SCOPE_DENIED: () => "refused",
  // The app serves extensions from a version on (native-host.md, "Versions").
  INVALID: (m) => (m === "extension_too_old" ? m : "unknown"),
  // An app older than this extension lacks the command.
  UNKNOWN_COMMAND: () => "app_too_old",
  NOT_FOUND: () => "unknown",
  CONFLICT: () => "unknown",
  CURSOR_EXPIRED: () => "unknown",
  LIBRARY_LOCKED: () => "unknown",
  // Only agents and the command line are rate limited; the extension never meets it.
  RATE_LIMITED: () => "unknown",
  INTERNAL: () => "unknown",
  // The image could not be downloaded. A refused address (blocked_address) and every other
  // reason that is not retryable will fail the same way again; the rest may work later. The
  // extension never resends it as a link.
  FETCH_FAILED: (m, retryable) =>
    retryable ? "fetch_failed" : m === "not_media" || m === "file_too_large" ? m : "not_fetchable",
};

/** The state for an error object from a reply (top-level or an outcome's). */
function fromError(error: Obj): State {
  const details = error["details"];
  const reason = isObj(details) && typeof details["reason"] === "string" ? details["reason"] : "";
  const mapped = Object.hasOwn(HOST_FAIL, reason) ? HOST_FAIL[reason] : undefined;
  const code = error["code"];
  if (typeof code !== "string" || !Object.hasOwn(BY_CODE, code)) return problem("unknown");
  return problem(BY_CODE[code as ErrorCode](mapped, error["retryable"] === true));
}

/** The state after an `items.add` request with the given id. */
export function stateFromSave(reply: unknown, id: string): State {
  if (!isObj(reply)) return problem("bad_reply");

  if (reply["host"] === "queued") {
    return reply["id"] === id && typeof reply["entry"] === "string"
      ? { kind: "saved", queued: true, ...(isAway(reply["why"]) && { away: true }) }
      : problem("bad_reply");
  }

  if (reply["status"] === "ok") {
    const result = reply["result"];
    if (reply["id"] !== id || !isObj(result) || !Array.isArray(result["outcomes"])) {
      return problem("bad_reply");
    }
    // One input was sent, so exactly one outcome must come back.
    const outcomes: unknown[] = result["outcomes"];
    const outcome = outcomes[0];
    if (outcomes.length !== 1 || !isObj(outcome)) return problem("bad_reply");
    // A duplicate is already in the library: from the user's side, it is saved.
    if (outcome["status"] === "added" || outcome["status"] === "duplicate") {
      const item = outcome["id"];
      return {
        kind: "saved",
        queued: false,
        ...(typeof item === "string" && ITEM_ID_PATTERN.test(item) && { item }),
        ...(outcome["status"] === "duplicate" && { there: true }),
        ...(outcome["picture"] === "added" && { picture: true }),
        ...placedBy(outcome, result),
      };
    }
    if (outcome["status"] === "failed") {
      const error = outcome["error"];
      return isObj(error) ? fromError(error) : problem("unknown");
    }
    // A status this extension does not know can only come from a newer app (within 1.x the
    // contract only grows), so it is the too-old case.
    return typeof outcome["status"] === "string"
      ? problem("extension_too_old")
      : problem("bad_reply");
  }

  if (reply["status"] === "error") {
    const error = reply["error"];
    // `id: null` is how the host answers a message whose id it could not read.
    if ((reply["id"] !== id && reply["id"] !== null) || !isObj(error)) return problem("bad_reply");
    return fromError(error);
  }

  return problem("bad_reply");
}

/** The states after an `items.add` request of `count` inputs, in their order. */
export function statesFromSave(reply: unknown, id: string, count: number): State[] {
  const result = isObj(reply) ? reply["result"] : undefined;
  const outcomes: unknown[] =
    isObj(result) && Array.isArray(result["outcomes"]) ? result["outcomes"] : [];
  // Anything but an answer to each of them holds for all of them alike.
  if (!isObj(reply) || outcomes.length !== count) {
    return new Array<State>(count).fill(
      outcomes.length > 0 ? problem("bad_reply") : stateFromSave(reply, id),
    );
  }
  return outcomes.map((_, index) => {
    const own = outcomes.filter((one) => isObj(one) && one["index"] === index);
    return stateFromSave({ ...reply, result: { ...(result as Obj), outcomes: own } }, id);
  });
}

/** Chrome's wording when the host manifest is missing or does not list this extension. */
export function stateFromTransportError(error: unknown): State {
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|forbidden/i.test(message)) return problem("not_installed");
  return problem("unknown");
}
