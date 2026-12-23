// Squurl's own updates as the interface shows them (rounds 16 and 18): the note
// at the rail's foot and the toast after an update, and one shared copy of
// the host's update state. The state is the shell's (BRIDGE.md, "Updates"); nothing here goes
// online.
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
  /** What puts it away reads "Later", unless it does not come back. */
  later?: string;
  onLater: () => void;
}

/** "Squurl 1.0", or "Squurl" when no version is left to show. */
export const squurl = (version: string) => {
  const v = shownVersion(version);
  return v ? `Squurl ${v}` : "Squurl";
};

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
