// What the Collections mode can do, as one controller the shell creates once: create, rename,
// recolour, set a cover, reorder and delete collections, and make one for a selection. Every change
// goes through the Core API, shows at once (optimistically) and offers Undo through the shell's
// toast, which also puts it on the session's Cmd+Z list.
import type {
  ActivityID,
  Collection,
  CollectionID,
  HexColor,
  Item,
  ItemID,
} from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import {
  addToCollection,
  type Covers,
  createCollection,
  deleteCollection,
  type LibraryStore,
  loadCovers,
  moveCollection,
  PartialChangeError,
  reorderPosition,
  updateCollection,
  withOptimisticCollections,
} from "@squurl/data";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plural } from "../shell/messages.ts";

export type Toast = (title: string, activityIds?: readonly ActivityID[]) => void;

export interface CollectionsController {
  /** The new-collection card is open in the Collections mode. */
  creating: boolean;
  /** Opens the Collections mode with a new collection's name field focused (Cmd+N). */
  startCreate(): void;
  cancelCreate(): void;
  /** A collection this controller just made, for the view to focus once it shows. */
  created: CollectionID | null;
  clearCreated(): void;
  create(name: string): Promise<void>;
  /** Makes a collection and adds items to it, as one change to undo. */
  createWith(name: string, ids: readonly ItemID[]): Promise<void>;
  rename(c: Collection, name: string): Promise<void>;
  setColour(c: Collection, hex: HexColor | null): Promise<void>;
  setCover(c: Collection, item: ItemID | null): Promise<void>;
  /** Moves `c` to `toIndex` in `shown` (the order on screen). */
  move(c: Collection, shown: readonly Collection[], toIndex: number): Promise<void>;
  remove(c: Collection): Promise<void>;
}

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

const replace =
  (id: CollectionID, patch: Partial<Collection>) =>
  (list: readonly Collection[]): Collection[] =>
    list.map((c) => (c.id === id ? { ...c, ...patch } : c));

export interface CollectionsOptions {
  client: CoreClient;
  store: LibraryStore | null;
  toast: Toast;
  /** Switches the shell to the Collections mode. */
  showCollections(): void;
}

export function useCollections({
  client,
  store,
  toast,
  showCollections,
}: CollectionsOptions): CollectionsController {
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CollectionID | null>(null);

  const change = useCallback(
    async (
      failure: string,
      apply: ((list: readonly Collection[]) => readonly Collection[]) | null,
      run: () => Promise<{ activityIds: ActivityID[] }>,
      done: string,
    ) => {
      try {
        const r = apply ? await withOptimisticCollections(store, apply, run) : await run();
        if (r.activityIds.length > 0) toast(done, r.activityIds);
      } catch (e) {
        toast(`${failure}: ${message(e)}`);
      }
    },
    [store, toast],
  );

  const startCreate = useCallback(() => {
    showCollections();
    setCreating(true);
  }, [showCollections]);
  const cancelCreate = useCallback(() => setCreating(false), []);
  const clearCreated = useCallback(() => setCreated(null), []);

  const create = useCallback(
    async (name: string) => {
      setCreating(false);
      try {
        const r = await createCollection(client, { name });
        setCreated(r.collection.id);
        toast(`Created the collection ${r.collection.name}`, r.activityIds);
      } catch (e) {
        toast(`Could not create the collection: ${message(e)}`);
      }
    },
    [client, toast],
  );

  const createWith = useCallback(
    async (name: string, ids: readonly ItemID[]) => {
      let made: { collection: Collection; activityIds: ActivityID[] };
      try {
        made = await createCollection(client, { name });
      } catch (e) {
        toast(`Could not create the collection: ${message(e)}`);
        return;
      }
      const c = made.collection;
      const done = (n: number) => `Added ${plural(n, "item")} to the new collection ${c.name}`;
      try {
        const r = await addToCollection(client, c.id, ids);
        toast(done(r.changed), [...made.activityIds, ...r.activityIds]);
      } catch (e) {
        const partial = e instanceof PartialChangeError ? e : null;
        const n = partial?.doneIds.length ?? 0;
        const rest = plural(ids.length - n, "item");
        toast(`${done(n)}. ${rest} could not be added: ${message(e)}`, [
          ...made.activityIds,
          ...(partial?.done.activityIds ?? []),
        ]);
      }
    },
    [client, toast],
  );

  const rename = useCallback(
    (c: Collection, name: string) => {
      const clean = name.trim().slice(0, 200);
      if (!clean || clean === c.name) return Promise.resolve();
      return change(
        "Could not rename",
        replace(c.id, { name: clean }),
        () => updateCollection(client, c.id, { name: clean }),
        `Renamed ${c.name} to ${clean}`,
      );
    },
    [change, client],
  );

  const setColour = useCallback(
    (c: Collection, hex: HexColor | null) => {
      if ((c.color ?? null) === hex) return Promise.resolve();
      const { color: _, ...rest } = c;
      return change(
        "Could not change the colour",
        (list) => list.map((x) => (x.id === c.id ? (hex ? { ...x, color: hex } : rest) : x)),
        () => updateCollection(client, c.id, { color: hex }),
        hex ? `Changed the colour of ${c.name}` : `Removed the colour of ${c.name}`,
      );
    },
    [change, client],
  );

  const setCover = useCallback(
    (c: Collection, item: ItemID | null) =>
      change(
        "Could not change the cover",
        null,
        () => updateCollection(client, c.id, { coverItemId: item }),
        item ? `Set the cover of ${c.name}` : `${c.name} shows its newest items again`,
      ),
    [change, client],
  );

  const move = useCallback(
    (c: Collection, shown: readonly Collection[], toIndex: number) => {
      const position = reorderPosition(shown, c.id, toIndex);
      if (position === null) return Promise.resolve();
      return change(
        "Could not move the collection",
        (list) => moveCollection(list, c.id, toIndex),
        () => updateCollection(client, c.id, { position }),
        `Moved ${c.name}`,
      );
    },
    [change, client],
  );

  const remove = useCallback(
    (c: Collection) =>
      change(
        "Could not delete the collection",
        (list) => list.filter((x) => x.id !== c.id && x.parentId !== c.id),
        () => deleteCollection(client, c.id),
        `Deleted the collection ${c.name}`,
      ),
    [change, client],
  );

  return useMemo(
    () => ({
      creating,
      startCreate,
      cancelCreate,
      created,
      clearCreated,
      create,
      createWith,
      rename,
      setColour,
      setCover,
      move,
      remove,
    }),
    [
      creating,
      startCreate,
      cancelCreate,
      created,
      clearCreated,
      create,
      createWith,
      rename,
      setColour,
      setCover,
      move,
      remove,
    ],
  );
}

/**
 * Cover items for each collection, reloaded whenever the store hands over a new list (it does
 * so after any change to collections, their items, or media). The last covers stay on screen
 * while new ones load; null until the first load.
 */
export function useCovers(client: CoreClient, collections: readonly Collection[]): Covers | null {
  const [covers, setCovers] = useState<Covers | null>(null);
  const started = useRef(0);
  useEffect(() => {
    const n = ++started.current;
    loadCovers(client, collections).then(
      (c) => {
        if (n === started.current) setCovers(c);
      },
      () => {
        if (n === started.current) setCovers((prev) => prev ?? new Map<CollectionID, Item[]>());
      },
    );
  }, [client, collections]);
  return covers;
}
