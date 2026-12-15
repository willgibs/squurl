// Squurl's own updates as the interface shows them (rounds 16 and 18): the words of Settings'
// Updates group, the note at the rail's foot and the toast after an update, and one shared copy of
// the host's update state. The state is the shell's (BRIDGE.md, "Updates"); nothing here goes
// online.
import { lastUsed, type UpdateRowView } from "@squurl/ui";
import { useSyncExternalStore } from "react";
import type { HostServices, HostUpdates, UpdateState } from "../host.ts";
import { shownVersion } from "./messages.ts";

/** The note at the rail's foot: its words and its two buttons. */
export interface UpdateNoteView {
  /** Which note, and for which version: a new key is a new note (announced, focus handed on). */
  key: string;
  title: string;
  text: string;
  /** "Restart to Update" or "Try Again". */
  act: string;
  onAct: () => void;
  onLater: () => void;
}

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

/** "Squurl 1.0", or "Squurl" when no version is left to show. */
const squurl = (version: string) => {
  const v = shownVersion(version);
  return v ? `Squurl ${v}` : "Squurl";
};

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

/** The note at the rail's foot for a state, or null (round 18, B; w2 and w6). */
export function updateNote(
  s: UpdateState | null | undefined,
  hidden: ReadonlySet<string>,
): Omit<UpdateNoteView, "onAct" | "onLater"> | null {
  if (!s?.available) return null;
  const a = shownVersion(s.available);
  if (!a) return null;
  if (s.phase === "ready" && !s.noteDismissed) {
    const key = `ready:${s.available}`;
    if (hidden.has(key)) return null;
    return {
      key,
      title: `Squurl ${a} is ready`,
      text: "It installs the next time you quit Squurl.",
      act: "Restart to Update",
    };
  }
  if (s.phase === "failed") {
    const key = `failed:${s.available}`;
    if (hidden.has(key)) return null;
    const v = shownVersion(s.current);
    return {
      key,
      title: "The update was not installed",
      text: `Squurl ${a} could not be installed${v ? `, so this is still ${v}` : ""}. Your library is unchanged.`,
      act: "Try Again",
    };
  }
  return null;
}

/** The toast once after an update (round 18, What's new B), or null. */
export function updatedToast(s: UpdateState | null | undefined): string | null {
  if (!s?.updatedFrom) return null;
  return `Updated to ${squurl(s.current)}`;
}

/**
 * One copy of the host's update state for every part of the page: subscribed to the event first,
 * then asked (events are not replayed); an event that arrives before the answer wins over it.
 * `undefined` until known, `null` when the host would not say.
 */
export interface UpdateStore {
  get(): UpdateState | null | undefined;
  subscribe(listener: () => void): () => void;
}

const stores = new WeakMap<HostUpdates, UpdateStore>();

export function updateStore(updates: HostUpdates): UpdateStore {
  const had = stores.get(updates);
  if (had) return had;
  let state: UpdateState | null | undefined;
  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;
  let round = 0;
  const set = (next: UpdateState | null) => {
    state = next;
    for (const l of listeners) l();
  };
  const store: UpdateStore = {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      if (!stop) {
        const mine = ++round;
        let heard = false;
        stop = updates.onChange((next) => {
          heard = true;
          set(next);
        });
        updates.state().then(
          (next) => {
            if (mine === round && !heard) set(next);
          },
          () => {
            if (mine === round && !heard && state === undefined) set(null);
          },
        );
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && stop) {
          stop();
          stop = null;
          round++;
        }
      };
    },
  };
  stores.set(updates, store);
  return store;
}

const NONE: UpdateStore = { get: () => null, subscribe: () => () => {} };

/**
 * The host's update state: `undefined` until the shell answers, `null` when there is no host for
 * updates (a browser) or it would not say.
 */
export function useUpdateState(host: HostServices): UpdateState | null | undefined {
  const store = host.updates ? updateStore(host.updates) : NONE;
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
