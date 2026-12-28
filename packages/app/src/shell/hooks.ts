import type { CoreClient } from "@squurl/core-client";
import {
  ItemQuery,
  type LibrarySnapshot,
  LibraryStore,
  type LibraryStoreOptions,
  type LikeAsk,
  SimilarQuery,
  type ViewQuery,
} from "@squurl/data";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const noop = () => () => {};

/**
 * The library store for a client. Created in an effect (not during render) so StrictMode's
 * mount, unmount, mount gives a working store rather than a disposed one.
 */
export function useLibrary(
  client: CoreClient,
  options: LibraryStoreOptions | undefined,
): { store: LibraryStore | null; snap: LibrarySnapshot | null } {
  const [held, setHeld] = useState<{ client: CoreClient; store: LibraryStore } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: options are read once per client.
  useEffect(() => {
    const s = new LibraryStore(client, options);
    setHeld({ client, store: s });
    void s.start();
    return () => s.dispose();
  }, [client]);
  // A store of another client (the samples opened or left) is never shown as this one's.
  const store = held?.client === client ? held.store : null;
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

/**
 * One live query per view and search; disposed when either changes. With `like`, the list is
 * the pictures nearest to one (More like this), the view's filter narrowing them.
 */
export function useItemQuery(
  client: CoreClient,
  query: ViewQuery | null,
  like: LikeAsk | null = null,
): ItemQuery | null {
  // A larger limit asks again in place (`SimilarQuery.more`), and so does another order
  // (`orderBy`), so neither is part of the key.
  const key = query
    ? JSON.stringify([query.filter, like && { id: like.id, look: like.look, sort: like.sort }])
    : "";
  const [current, setCurrent] = useState<{ client: CoreClient; query: ItemQuery } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by the query's JSON.
  useEffect(() => {
    if (!query) {
      setCurrent(null);
      return;
    }
    const q = like ? new SimilarQuery(client, query, like) : new ItemQuery(client, query);
    setCurrent({ client, query: q });
    return () => q.dispose();
  }, [client, key]);
  const items = current?.client === client ? current.query : null;
  const sort = query?.sort;
  useEffect(() => {
    if (items && sort) void items.orderBy(sort);
  }, [items, sort]);
  return items;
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

/**
 * One function for as long as the component lives, which always runs the newest `fn`. For what
 * keeps a function past the render that made it: a toast's button, the host, an answer still on its
 * way. An effect's own listener uses React's `useEffectEvent`; a function only passed down as a prop
 * needs neither.
 */
export function useEvent<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback((...args: A) => latest.current(...args), []);
}
