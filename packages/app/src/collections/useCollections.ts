// What the Collections mode can do, as one controller the shell creates once: create, rename,
// recolour, set a cover, reorder and delete collections, and make one for a selection. Every change
// goes through the Core API, shows at once (optimistically) and offers Undo through the shell's
// toast, which also puts it on the session's Cmd+Z list.
import type { Collection, CollectionID, HexColor, ItemID, UndoTarget } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { LibraryStore } from "@squurl/data";
import { useCallback, useMemo, useState } from "react";
import { PREFERENCES, usePreference } from "../preferences.ts";
import { doWith } from "../shell/acts.ts";
import { doingPart } from "../shell/parts.ts";
import type { SearchClockOptions } from "../shell/useSearchConditions.tsx";
import type { CollectionSort } from "../shell/views.ts";
import type { Shelves } from "./shelves.ts";
import { useShelves } from "./useShelves.ts";

export type Toast = (title: string, undoable?: UndoTarget) => void;

/** What is done to collections. Resolves once it is done, or was refused and that has been said. */
export interface CollectionActs {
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
  /** Has new saves go to `c`, or to the Inbox again for null. */
  saveHere(c: Collection | null): Promise<void>;
  /** Keeps `c` out of sight, with the collections inside it (`all` is the list it is in). */
  hide(c: Collection, all: readonly Collection[]): Promise<void>;
  /** Brings `c` back to where it was. */
  unhide(c: Collection): Promise<void>;
  /** Deletes `c` and the collections inside it (`all` is the list it is in). */
  remove(c: Collection, all: readonly Collection[]): Promise<void>;
}

/** What the acts need (collectionActs.ts). */
export interface CollectionActOptions
  extends Pick<CollectionsOptions, "client" | "store" | "toast"> {
  /** Told of a collection made alone. */
  setCreated(id: CollectionID): void;
}

export interface CollectionsController extends CollectionActs {
  /** The page's shelves, kept while another page shows. */
  shelves: Shelves | null;
  /** The shelves' order, remembered between launches. */
  sort: CollectionSort;
  setSort(sort: CollectionSort): void;
  /** The new-collection card is open in the Collections mode. */
  creating: boolean;
  /** Opens the Collections mode with a new collection's name field focused (Cmd+N). */
  startCreate(): void;
  cancelCreate(): void;
  /** A collection this controller just made, for the view to focus once it shows. */
  created: CollectionID | null;
  clearCreated(): void;
}

export interface CollectionsOptions {
  client: CoreClient;
  store: LibraryStore | null;
  toast: Toast;
  /** The search's clock, for the shelves of kept searches. */
  clock: SearchClockOptions | undefined;
  /** Switches the shell to the Collections mode. */
  showCollections(): void;
}

export function useCollections({
  client,
  store,
  toast,
  clock,
  showCollections,
}: CollectionsOptions): CollectionsController {
  const shelves = useShelves(client, store, clock);
  const [sort, setSort] = usePreference(PREFERENCES.collectionOrder);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CollectionID | null>(null);

  const startCreate = useCallback(() => {
    showCollections();
    setCreating(true);
  }, [showCollections]);
  const cancelCreate = useCallback(() => setCreating(false), []);
  const clearCreated = useCallback(() => setCreated(null), []);

  const acts = useMemo<CollectionActs>(() => {
    const ask =
      <K extends keyof CollectionActs>(name: K) =>
      async (...given: Parameters<CollectionActs[K]>): Promise<void> => {
        await doWith(doingPart, (d) => {
          const all = d.collectionActs({ client, store, toast, setCreated });
          return (all[name] as (...those: typeof given) => Promise<void>)(...given);
        });
      };
    const create = ask("create");
    return {
      create: (name) => {
        setCreating(false);
        return create(name);
      },
      createWith: ask("createWith"),
      rename: ask("rename"),
      setColor: ask("setColor"),
      setCover: ask("setCover"),
      nest: ask("nest"),
      move: ask("move"),
      saveHere: ask("saveHere"),
      hide: ask("hide"),
      unhide: ask("unhide"),
      remove: ask("remove"),
    };
  }, [client, store, toast]);

  return useMemo(
    () => ({
      shelves,
      sort,
      setSort,
      creating,
      startCreate,
      cancelCreate,
      created,
      clearCreated,
      ...acts,
    }),
    [shelves, sort, setSort, creating, startCreate, cancelCreate, created, clearCreated, acts],
  );
}
