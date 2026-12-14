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
  applyReorder,
  type Covers,
  createCollection,
  deleteCollection,
  isSiblingsChanged,
  type LibraryStore,
  loadCovers,
  PartialChangeError,
  reorderCollections,
  reorderPlan,
  updateCollection,
  withChildren,
  withOptimisticCollections,
} from "@squurl/data";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { plural } from "../shell/messages.ts";
import { displayName, typedName } from "./names.ts";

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
  setColor(c: Collection, hex: HexColor | null): Promise<void>;
  setCover(c: Collection, item: ItemID | null): Promise<void>;
  /** Moves `c` into `parent` (one level only), or to the top level for null (R17-3 d9). */
  nest(c: Collection, parent: Collection | null): Promise<void>;
  /** Moves `c` to `toIndex` in `shown` (the order on screen). */
  move(c: Collection, shown: readonly Collection[], toIndex: number): Promise<void>;
  /** Deletes `c` and the collections inside it (`all` is the list it is in). */
  remove(c: Collection, all: readonly Collection[]): Promise<void>;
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
      const clean = typedName(name);
      if (!clean) return;
      try {
        const r = await createCollection(client, { name: clean });
        setCreated(r.collection.id);
        toast(`Created the collection ${displayName(r.collection)}`, r.activityIds);
      } catch (e) {
        toast(`Could not create the collection: ${message(e)}`);
      }
    },
    [client, toast],
  );

  const createWith = useCallback(
    async (name: string, ids: readonly ItemID[]) => {
      const clean = typedName(name);
      if (!clean || ids.length === 0) return;
      let made: { collection: Collection; activityIds: ActivityID[] };
      try {
        made = await createCollection(client, { name: clean });
      } catch (e) {
        toast(`Could not create the collection: ${message(e)}`);
        return;
      }
      const c = made.collection;
      const done = (n: number) =>
        `Added ${plural(n, "item")} to the new collection ${displayName(c)}`;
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
      const clean = typedName(name);
      if (!clean || clean === c.name) return Promise.resolve();
      return change(
        "Could not rename",
        replace(c.id, { name: clean }),
        () => updateCollection(client, c.id, { name: clean }),
        `Renamed ${displayName(c)} to ${displayName({ name: clean })}`,
      );
    },
    [change, client],
  );

  const setColor = useCallback(
    (c: Collection, hex: HexColor | null) => {
      if ((c.color ?? null) === hex) return Promise.resolve();
      return change(
        "Could not change the color",
        // Laid over whatever the list holds now (another pending change may have renamed it).
        (list) =>
          list.map((x) => {
            if (x.id !== c.id) return x;
            if (hex) return { ...x, color: hex };
            const { color: _, ...rest } = x;
            return rest;
          }),
        () => updateCollection(client, c.id, { color: hex }),
        hex ? `Changed the color of ${displayName(c)}` : `Removed the color of ${displayName(c)}`,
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
        item
          ? `Set the cover of ${displayName(c)}`
          : `${displayName(c)} shows its newest items again`,
      ),
    [change, client],
  );

  const nest = useCallback(
    (c: Collection, parent: Collection | null) =>
      change(
        "Could not move the collection",
        (list) =>
          list.map((x) => {
            if (x.id !== c.id) return x;
            const { parentId: _, ...rest } = x;
            return parent ? { ...rest, parentId: parent.id } : rest;
          }),
        () => updateCollection(client, c.id, { parentId: parent?.id ?? null }),
        parent
          ? `Moved ${displayName(c)} into ${displayName(parent)}`
          : `Moved ${displayName(c)} to the top level`,
      ),
    [change, client],
  );

  const move = useCallback(
    async (c: Collection, shown: readonly Collection[], toIndex: number) => {
      const plan = reorderPlan(shown, c.id, toIndex);
      if (plan === null) return;
      // The whole level in its new order, as one change and one undo. The core's order is shown
      // at once: a parent takes its children with it, as the core will show it.
      try {
        const r = await withOptimisticCollections(
          store,
          (list) => applyReorder(list, plan),
          () => reorderCollections(client, plan),
        );
        if (r.activityIds.length > 0) toast(`Moved ${displayName(c)}`, r.activityIds);
      } catch (e) {
        // Nothing moved. The list shown may be behind the core (another client added, removed
        // or moved one, or a collection here has gone: NOT_FOUND), so read the real order.
        void store?.reloadCollections();
        if (isSiblingsChanged(e)) {
          toast(`Could not move ${displayName(c)}: the collections changed meanwhile`);
          return;
        }
        toast(`Could not move the collection: ${message(e)}`);
      }
    },
    [client, store, toast],
  );

  const remove = useCallback(
    (c: Collection, all: readonly Collection[]) => {
      const inside = withChildren(all, c.id).filter((x) => x.id !== c.id);
      const name = displayName(c);
      // Collections inside it go too (collections.delete): say so, and Undo brings all back.
      const done =
        inside.length === 0
          ? `Deleted the collection ${name}`
          : inside.length === 1
            ? `Deleted the collection ${name} and ${displayName(inside[0] as Collection)} inside it`
            : `Deleted the collection ${name} and the ${inside.length} collections inside it`;
      return change(
        "Could not delete the collection",
        (list) => list.filter((x) => x.id !== c.id && x.parentId !== c.id),
        () => deleteCollection(client, c.id),
        done,
      );
    },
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
      setColor,
      setCover,
      nest,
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
      setColor,
      setCover,
      nest,
      move,
      remove,
    ],
  );
}

/**
 * Cover items for the collections on screen (`visible`, null for every one). Each cover is
 * loaded when its card first comes near the view and again, still only while on screen, when
 * the store hands over a new list (after any change to collections, their items or media); a
 * board of hundreds of collections costs a screenful of queries, not hundreds. The last covers
 * stay shown while new ones load; null until the first cards' covers are in.
 */
export function useCovers(
  client: CoreClient,
  collections: readonly Collection[],
  visible: ReadonlySet<CollectionID> | null = null,
): Covers | null {
  const [covers, setCovers] = useState<Covers | null>(null);
  // Each new list is a new generation; a cover is current when loaded (or loading) for it.
  const gen = useRef({ list: collections, n: 1 });
  if (gen.current.list !== collections) gen.current = { list: collections, n: gen.current.n + 1 };
  const loaded = useRef(new Map<CollectionID, number>());
  const asked = useRef(new Map<CollectionID, number>());
  useEffect(() => {
    const n = gen.current.n;
    const wanted = collections.filter(
      (c) =>
        (visible === null || visible.has(c.id)) &&
        (asked.current.get(c.id) ?? 0) < n &&
        (loaded.current.get(c.id) ?? 0) < n,
    );
    if (wanted.length === 0) {
      // Nothing to load: settle (an empty board, or every card on screen is current).
      if (collections.length === 0 || visible === null || visible.size > 0) {
        setCovers((prev) => prev ?? new Map<CollectionID, Item[]>());
      }
      return;
    }
    for (const c of wanted) asked.current.set(c.id, n);
    const done = (got: Map<CollectionID, Item[]> | null) => {
      // An answer for an older list never replaces one for a newer list.
      const fresh = wanted.filter((c) => (loaded.current.get(c.id) ?? 0) < n);
      if (got) for (const c of fresh) loaded.current.set(c.id, n);
      else for (const c of fresh) if (asked.current.get(c.id) === n) asked.current.delete(c.id);
      setCovers((prev) => {
        const next = new Map(prev ?? []);
        for (const c of fresh) {
          const items = got?.get(c.id);
          if (items) next.set(c.id, items);
        }
        return next;
      });
    };
    loadCovers(client, wanted).then(done, () => done(null));
  }, [client, collections, visible]);
  return covers;
}
