// Turns what the native host says (or fails to say) into what the toolbar button shows.
// Host replies are untrusted input: they are validated before use, and no text from a reply
// is ever shown or acted on; every string the user sees is in TITLES below.

/** Why something went wrong. Never shown as such; it picks one of the titles below. */
export type FailReason =
  | "not_installed"
  | "not_paired"
  | "revoked"
  | "spool_full"
  | "unsupported_url"
  | "url_too_long"
  | "refused"
  | "app_not_running"
  | "timeout"
  | "bad_reply"
  | "unknown";

/**
 * At rest there is nothing to show, whether the app is open or closed (a save works either way).
 * A save shows a brief check mark; only a problem keeps a badge.
 */
export type State =
  | { kind: "idle" }
  | { kind: "saved"; queued: boolean }
  | { kind: "problem"; reason: FailReason };

export interface Badge {
  text: string;
  title: string;
}

/** The badge after a save. The browser's default badge colours are used. */
export const CHECK = "✓";
export const PROBLEM = "!";

/** Every string the user can see. Wording is the owner's call; keep it all here. */
export const TITLES = {
  idle: "Squurl",
  saved: "Saved to Squurl",
  queued: "Saved. Squurl will add it when it next opens.",
  notInstalled: "Squurl is not installed, or has not been opened yet",
  notPaired: "Turn on the browser extension in Squurl Settings.",
  inboxFull: "Could not save. Open Squurl and try again.",
  unsaveable: "Could not save this address.",
  failed: "Could not save. Try again.",
} as const;

const PROBLEM_TITLES: Record<FailReason, string> = {
  not_installed: TITLES.notInstalled,
  not_paired: TITLES.notPaired,
  revoked: TITLES.notPaired,
  spool_full: TITLES.inboxFull,
  unsupported_url: TITLES.unsaveable,
  url_too_long: TITLES.unsaveable,
  refused: TITLES.failed,
  app_not_running: TITLES.failed,
  timeout: TITLES.failed,
  bad_reply: TITLES.failed,
  unknown: TITLES.failed,
};

export function badgeFor(state: State): Badge {
  switch (state.kind) {
    case "idle":
      return { text: "", title: TITLES.idle };
    case "saved":
      return { text: CHECK, title: state.queued ? TITLES.queued : TITLES.saved };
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
};

/** The state after a status question (`{host:"status"}`). */
export function stateFromStatus(reply: unknown): State {
  if (!isObj(reply) || reply["host"] !== "status" || typeof reply["paired"] !== "boolean") {
    return problem("bad_reply");
  }
  if (reply["app"] !== "running" && reply["app"] !== "closed") return problem("bad_reply");
  return reply["paired"] ? { kind: "idle" } : problem("not_paired");
}

/** The state after an `items.add` request with the given id. */
export function stateFromSave(reply: unknown, id: string): State {
  if (!isObj(reply)) return problem("bad_reply");

  if (reply["host"] === "queued") {
    return reply["id"] === id && typeof reply["entry"] === "string"
      ? { kind: "saved", queued: true }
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
      return { kind: "saved", queued: false };
    }
    if (outcome["status"] === "failed") return problem("unknown");
    return problem("bad_reply");
  }

  if (reply["status"] === "error") {
    const error = reply["error"];
    // `id: null` is how the host answers a message whose id it could not read.
    if ((reply["id"] !== id && reply["id"] !== null) || !isObj(error)) return problem("bad_reply");
    const details = error["details"];
    const reason = isObj(details) && typeof details["reason"] === "string" ? details["reason"] : "";
    const mapped = Object.hasOwn(HOST_FAIL, reason) ? HOST_FAIL[reason] : undefined;
    switch (error["code"]) {
      // A save is spooled when the app is closed, so APP_NOT_RUNNING means it was not saved:
      // the spool is full or unwritable, or the app quit mid-request (retryable).
      case "APP_NOT_RUNNING":
        return problem(mapped === "spool_full" ? "spool_full" : "app_not_running");
      // ACCESS_DENIED is proposed for API 0.2 and not yet in the generated ErrorCode.
      case "ACCESS_DENIED":
        return problem(mapped === "not_paired" || mapped === "revoked" ? mapped : "refused");
      case "SCOPE_DENIED":
        return problem("refused");
      default:
        return problem("unknown");
    }
  }

  return problem("bad_reply");
}

/** Chrome's wording when the host manifest is missing or does not list this extension. */
export function stateFromTransportError(error: unknown): State {
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|forbidden/i.test(message)) return problem("not_installed");
  return problem("unknown");
}
