// Turns what the native host says (or fails to say) into one of four visible states.
// Host replies are untrusted input: they are validated before use, and no text from a reply
// is ever shown or acted on; the wording below is ours.

export type FailReason =
  | "not_paired"
  | "revoked"
  | "spool_full"
  | "unsupported_url"
  | "url_too_long"
  | "refused"
  | "bad_reply"
  | "unknown";

export type State =
  | { kind: "connected"; last?: "saved" | "duplicate" }
  | { kind: "closed"; queued: boolean }
  | { kind: "no_host" }
  | { kind: "failed"; reason: FailReason };

export interface Badge {
  text: string;
  title: string;
}

const FAIL_TITLES: Record<FailReason, string> = {
  not_paired: "Squurl: turn on the browser extension in Squurl Settings.",
  revoked: "Squurl: access was turned off. Turn it on in Squurl Settings.",
  spool_full: "Squurl: closed, and its Inbox is full. Open Squurl to continue.",
  unsupported_url: "Squurl: only web addresses (http or https) can be saved.",
  url_too_long: "Squurl: that address is too long to save.",
  refused: "Squurl: the save was refused.",
  bad_reply: "Squurl: the helper sent an answer that was not understood.",
  unknown: "Squurl: the save failed.",
};

export function badgeFor(state: State): Badge {
  switch (state.kind) {
    case "connected":
      return {
        text: "OK",
        title:
          state.last === "saved"
            ? "Squurl: saved."
            : state.last === "duplicate"
              ? "Squurl: already saved."
              : "Squurl: connected.",
      };
    case "closed":
      return {
        text: "WAIT",
        title: state.queued
          ? "Squurl: closed. Saved to the Inbox for when it opens."
          : "Squurl: closed. Saves wait in the Inbox until it opens.",
      };
    case "no_host":
      return {
        text: "NO",
        title: "Squurl: the Mac app's browser helper is not installed. Open Squurl Settings.",
      };
    case "failed":
      return { text: "ERR", title: FAIL_TITLES[state.reason] };
  }
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const HOST_FAIL: Record<string, FailReason> = {
  not_paired: "not_paired",
  revoked: "revoked",
  spool_full: "spool_full",
  spool_unwritable: "spool_full",
};

/** The state after a status question (`{host:"status"}`). */
export function stateFromStatus(reply: unknown): State {
  if (!isObj(reply) || reply["host"] !== "status" || typeof reply["paired"] !== "boolean") {
    return { kind: "failed", reason: "bad_reply" };
  }
  if (reply["paired"] === false) return { kind: "failed", reason: "not_paired" };
  if (reply["app"] === "running") return { kind: "connected" };
  if (reply["app"] === "closed") return { kind: "closed", queued: false };
  return { kind: "failed", reason: "bad_reply" };
}

/** The state after an `items.add` request with the given id. */
export function stateFromSave(reply: unknown, id: string): State {
  if (!isObj(reply)) return { kind: "failed", reason: "bad_reply" };

  if (reply["host"] === "queued") {
    return reply["id"] === id
      ? { kind: "closed", queued: true }
      : { kind: "failed", reason: "bad_reply" };
  }

  if (reply["status"] === "ok") {
    const result = reply["result"];
    if (reply["id"] !== id || !isObj(result) || !Array.isArray(result["outcomes"])) {
      return { kind: "failed", reason: "bad_reply" };
    }
    const outcome = result["outcomes"][0];
    if (!isObj(outcome)) return { kind: "failed", reason: "bad_reply" };
    if (outcome["status"] === "added") return { kind: "connected", last: "saved" };
    if (outcome["status"] === "duplicate") return { kind: "connected", last: "duplicate" };
    if (outcome["status"] === "failed") return { kind: "failed", reason: "unknown" };
    return { kind: "failed", reason: "bad_reply" };
  }

  if (reply["status"] === "error") {
    const error = reply["error"];
    if ((reply["id"] !== id && reply["id"] !== null) || !isObj(error)) {
      return { kind: "failed", reason: "bad_reply" };
    }
    const details = error["details"];
    const reason = isObj(details) && typeof details["reason"] === "string" ? details["reason"] : "";
    const mapped = Object.hasOwn(HOST_FAIL, reason) ? HOST_FAIL[reason] : undefined;
    if (error["code"] === "APP_NOT_RUNNING") {
      return mapped !== undefined
        ? { kind: "failed", reason: mapped }
        : { kind: "closed", queued: false };
    }
    if (error["code"] === "ACCESS_DENIED") {
      return { kind: "failed", reason: mapped ?? "refused" };
    }
    if (error["code"] === "SCOPE_DENIED") return { kind: "failed", reason: "refused" };
    return { kind: "failed", reason: "unknown" };
  }

  return { kind: "failed", reason: "bad_reply" };
}

/** Chrome's wording when the host manifest is missing or does not list this extension. */
export function stateFromTransportError(error: unknown): State {
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|forbidden/i.test(message)) return { kind: "no_host" };
  return { kind: "failed", reason: "unknown" };
}
