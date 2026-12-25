// Settings' Updates group in words. The rail's note and the shared state are in updates.ts.
import { lastUsed, type UpdateRowView } from "@squurl/ui";
import type { UpdateState } from "../host.ts";
import { shownVersion } from "./partWords.ts";
import { squurl } from "./updateNote.ts";

/** What Settings shows: the rows in order, the switch among them while updates can run. */
export interface UpdatesWords {
  /** The status row comes before the switch (an update waits: round 18). */
  first: boolean;
  /** The switch row's state; absent while updates are off. */
  automatic: boolean | null;
  status: Omit<UpdateRowView, "actions"> & { actions: readonly UpdateAction[] };
}

/** A button of the status row, by what it does; Settings binds each to its command. */
export interface UpdateAction {
  does: "check" | "whatsNew" | "restart";
  label: string;
  outline?: boolean;
  disabled?: boolean;
}

const NEVER_RESTARTS = "It installs when you restart Squurl. Squurl never restarts by itself.";

const TRIES_TOMORROW = "It tries again tomorrow.";

const WONT_LOOK = "Squurl will not look again until you check.";

const OFF_LINE: Record<NonNullable<UpdateState["reason"]>, string> = {
  "not-set-up": "This build does not check for updates.",
  "not-in-applications": "Squurl cannot update itself while it runs from a temporary place.",
};

/** What a page with no host updates shows: this build does not check (Fable's answer 14). */
export function noUpdates(current: string): UpdateState {
  return {
    phase: "off",
    reason: "not-set-up",
    automatic: false,
    current,
    available: null,
    lastChecked: null,
    error: null,
    noteDismissed: false,
    updatedFrom: null,
  };
}

/**
 * When a check ended, as the app writes times (`lastUsed`): "today at 9:12 AM", "Monday",
 * "Nov 30". Null when there is no time to read.
 */
export function checkedWhen(iso: string | null, now: number, timeZone?: string): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const day = (t: number) =>
    new Intl.DateTimeFormat("en-CA", {
      ...(timeZone ? { timeZone } : {}),
      dateStyle: "short",
    }).format(t);
  const when = lastUsed(iso, now, timeZone);
  return day(at) === day(now) ? `today at ${when}` : when;
}

/** Settings › General › Updates for a state (round 16, A; Fable's answers of 8 December). */
export function updatesWords(s: UpdateState, now: number, timeZone?: string): UpdatesWords {
  const when = checkedWhen(s.lastChecked, now, timeZone);
  const checkNow: UpdateAction = { does: "check", label: "Check Now" };
  const a = s.available ? shownVersion(s.available) : "";
  const row = (
    title: string,
    detail: string | null,
    actions: readonly UpdateAction[],
    busy = false,
  ): UpdatesWords => ({
    first: false,
    automatic: s.automatic,
    status: { title, detail, actions, ...(busy ? { busy } : {}) },
  });
  switch (s.phase) {
    case "off":
      return {
        first: false,
        automatic: null,
        status: {
          title: squurl(s.current),
          detail: OFF_LINE[s.reason ?? "not-set-up"],
          actions: [],
        },
      };
    case "checking":
    case "downloading":
      // The download is quiet by decision: it reads as the check still under way.
      return row("Checking for updates…", when ? `Last checked ${when}` : null, [], true);
    case "ready":
    case "installing":
      if (!a) break;
      return {
        ...row(`Squurl ${a} is ready`, NEVER_RESTARTS, [
          { does: "whatsNew", label: "What’s New", outline: true },
          { does: "restart", label: "Restart to Update", disabled: s.phase === "installing" },
        ]),
        first: true,
      };
    case "failed": {
      const again: UpdateAction = { does: "check", label: "Try Again" };
      if (a) {
        const v = shownVersion(s.current);
        return row(
          "The update was not installed",
          `Squurl ${a} could not be installed${v ? `, so this is still ${v}` : ""}. Your library is unchanged.`,
          [again],
        );
      }
      // "It tries again tomorrow" is true only while Squurl checks by itself.
      const next = s.automatic ? TRIES_TOMORROW : null;
      const reach =
        s.error === "offline"
          ? `Squurl could not reach squurl.com${when ? ` ${when}` : ""}.${next ? ` ${next}` : ""}`
          : next;
      return row("Could not check for updates", reach, [again]);
    }
    default:
      break;
  }
  if (!s.automatic) {
    return row(squurl(s.current), when ? `Last checked ${when}. ${WONT_LOOK}` : WONT_LOOK, [
      checkNow,
    ]);
  }
  // Never checked: nothing is claimed about being up to date.
  if (!when) return row(squurl(s.current), null, [checkNow]);
  return row(`${squurl(s.current)} is up to date`, `Last checked ${when}`, [checkNow]);
}
