// One shared copy of the host's update state. The state is the shell's (BRIDGE.md, "Updates");
// nothing here goes online. What is said of it is in updateNote.ts.
import { useSyncExternalStore } from "react";
import type { HostServices, HostUpdates, UpdateState } from "../host.ts";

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
