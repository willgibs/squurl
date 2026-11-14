import type { CoreClient } from "@squurl/core-client";
import {
  ItemQuery,
  type LibrarySnapshot,
  LibraryStore,
  type LibraryStoreOptions,
  type ViewQuery,
} from "@squurl/data";
import { useEffect, useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * The library store for a client. Created in an effect (not during render) so StrictMode's
 * mount, unmount, mount gives a working store rather than a disposed one.
 */
export function useLibrary(
  client: CoreClient,
  options: LibraryStoreOptions | undefined,
): { store: LibraryStore | null; snap: LibrarySnapshot | null } {
  const [store, setStore] = useState<LibraryStore | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: options are read once per client.
  useEffect(() => {
    const s = new LibraryStore(client, options);
    setStore(s);
    void s.start();
    return () => s.dispose();
  }, [client]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

/** One live query per view and search; disposed when either changes. */
export function useItemQuery(client: CoreClient, query: ViewQuery | null): ItemQuery | null {
  const key = query ? JSON.stringify(query) : "";
  const [current, setCurrent] = useState<ItemQuery | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the query's JSON.
  useEffect(() => {
    if (!query) {
      setCurrent(null);
      return;
    }
    const q = new ItemQuery(client, query);
    setCurrent(q);
    return () => q.dispose();
  }, [client, key]);
  return current;
}

/** The value after it has been still for `ms`. */
export function useDebounced<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  useEffect(() => {
    if (Object.is(value, out)) return;
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms, out]);
  return out;
}
