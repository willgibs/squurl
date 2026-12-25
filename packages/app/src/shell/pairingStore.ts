// The pairing store as hooks: the shell owns one from just after the first screen, and the prompt
// (./Pairing.tsx) and Settings, both parts as well (./parts.ts), read it.
import type { CoreClient } from "@squurl/core-client";
import type { PairingSnapshot, PairingStore } from "@squurl/data";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { After } from "./parts.ts";

const noop = () => () => {};

/**
 * The pairing store for a client, created in an effect so StrictMode gets a live one, once its
 * code is here. The shell owns one, so Settings can ask the panel to show a waiting request, and
 * does not subscribe to it: only the prompt and an open Settings re-render when it changes.
 */
export function usePairingStore(client: CoreClient, after: After | null): PairingStore | null {
  const [store, setStore] = useState<PairingStore | null>(null);
  useEffect(() => {
    if (!after) return;
    const s = new after.PairingStore(client);
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, after]);
  return store;
}

/** A pairing store's snapshot, or null without one. */
export function usePairingSnapshot(store: PairingStore | null): PairingSnapshot | null {
  return useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
}
