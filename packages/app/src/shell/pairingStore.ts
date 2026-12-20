// The pairing store as hooks: the shell owns one from the first frame, and the prompt (./Pairing.tsx)
// and Settings, both parts fetched after it (./parts.ts), read it.
import type { CoreClient } from "@squurl/core-client";
import { type PairingSnapshot, PairingStore } from "@squurl/data";
import { useEffect, useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * The pairing store for a client, created in an effect so StrictMode gets a live one; null makes
 * no store. The shell owns one, so Settings can ask the panel to show a waiting request, and
 * does not subscribe to it: only the prompt and an open Settings re-render when it changes.
 */
export function usePairingStore(client: CoreClient | null): PairingStore | null {
  const [store, setStore] = useState<PairingStore | null>(null);
  useEffect(() => {
    if (!client) return;
    const s = new PairingStore(client);
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client]);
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

/** The pairing store for a client and its snapshot. */
export function usePairing(client: CoreClient): {
  store: PairingStore | null;
  snap: PairingSnapshot | null;
} {
  const store = usePairingStore(client);
  return { store, snap: usePairingSnapshot(store) };
}
