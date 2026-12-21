// The clients and activity stores as hooks. Settings' Agents and Activity pages read them, and so
// do the toolbar's agents popover and the collection marks, on the first frame: kept apart from
// Settings so those two do not pull Settings into the first chunk (./parts.ts).
import type { CoreClient } from "@squurl/core-client";
import {
  type ActivitySnapshot,
  ActivityStore,
  type ClientsSnapshot,
  ClientsStore,
} from "@squurl/data";
import { pointerOnUndo } from "@squurl/ui";
import { useEffect, useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/** The clients store for a client while `active`, created in an effect so StrictMode gets a live one. */
export function useClients(
  client: CoreClient,
  active: boolean,
  workingMs?: number,
): { store: ClientsStore | null; snap: ClientsSnapshot | null } {
  const [store, setStore] = useState<ClientsStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new ClientsStore(client, workingMs === undefined ? {} : { workingMs });
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, active, workingMs]);
  // Read again when the window becomes active: another app may have paired meanwhile.
  useEffect(() => {
    if (!store) return;
    const again = () => {
      if (document.visibilityState === "visible") void store.refresh();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [store]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

/** The activity store for a client while `active` (what agents did, R8-6). */
export function useActivity(
  client: CoreClient,
  active: boolean,
): { store: ActivityStore | null; snap: ActivitySnapshot | null } {
  const [store, setStore] = useState<ActivityStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new ActivityStore(client, undefined, { holdReads: pointerOnUndo });
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, active]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}
