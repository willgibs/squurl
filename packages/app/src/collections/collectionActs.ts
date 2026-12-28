// What the Collections page and the sidebar do to collections: each goes through the Core API, shows at once and
// says so with its Undo.
import type { Collection, CollectionID, HexColor, ItemID, UndoTarget } from "@squurl/api/types";
import { newBatchId } from "@squurl/core-client";
import {
  addToCollection,
  applyReorder,
  createCollection,
  deleteCollection,
  hideCollection,
  isSiblingsChanged,
  PartialChangeError,
  reorderCollections,
  reorderPlan,
  unhideCollection,
  updateCollection,
  withChildren,
  withOptimisticCollections,
} from "@squurl/data";
import { plural } from "../shell/messages.ts";
import { hidWords, stayHiddenWords } from "./hiddenWords.ts";
import { displayName, savesWords, typedName } from "./names.ts";
import type { CollectionActOptions, CollectionActs } from "./useCollections.ts";

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

const replace =
  (id: CollectionID, patch: Partial<Collection>) =>
  (list: readonly Collection[]): Collection[] =>
    list.map((c) => (c.id === id ? { ...c, ...patch } : c));

export function collectionActs({
  client,
  store,
  toast,
  setCreated,
}: CollectionActOptions): CollectionActs {
  const change = async (
    failure: string,
    apply: ((list: readonly Collection[]) => readonly Collection[]) | null,
    run: () => Promise<{ undo?: UndoTarget }>,
    done: string,
  ) => {
    try {
      const r = apply ? await withOptimisticCollections(store, apply, run) : await run();
      if (r.undo) toast(done, r.undo);
    } catch (e) {
      toast(`${failure}: ${message(e)}`);
    }
  };

  const create = async (name: string) => {
    const clean = typedName(name);
    if (!clean) return;
    try {
      const r = await createCollection(client, { name: clean });
      setCreated(r.collection.id);
      toast(`Created the collection ${displayName(r.collection)}`, r.undo);
    } catch (e) {
      toast(`Could not create the collection: ${message(e)}`);
    }
  };

  const createWith = async (name: string, ids: readonly ItemID[]) => {
    const clean = typedName(name);
    if (!clean || ids.length === 0) return;
    const batchId = newBatchId();
    let c: Collection;
    try {
      c = (await createCollection(client, { name: clean }, batchId)).collection;
    } catch (e) {
      toast(`Could not create the collection: ${message(e)}`);
      return;
    }
    const undo: UndoTarget = { kind: "batch", id: batchId };
    const done = (n: number) =>
      `Added ${plural(n, "item")} to the new collection ${displayName(c)}`;
    try {
      const r = await addToCollection(client, c.id, ids, batchId);
      toast(done(r.changed), undo);
    } catch (e) {
      const n = e instanceof PartialChangeError ? e.doneIds.length : 0;
      const rest = plural(ids.length - n, "item");
      toast(`${done(n)}. ${rest} could not be added: ${message(e)}`, undo);
    }
  };

  const rename = (c: Collection, name: string) => {
    const clean = typedName(name);
    if (!clean || clean === c.name) return Promise.resolve();
    return change(
      "Could not rename",
      replace(c.id, { name: clean }),
      () => updateCollection(client, c.id, { name: clean }),
      `Renamed ${displayName(c)} to ${displayName({ name: clean })}`,
    );
  };

  const setColor = (c: Collection, hex: HexColor | null) => {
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
  };

  const setCover = (c: Collection, item: ItemID | null) =>
    change(
      "Could not change the cover",
      null,
      () => updateCollection(client, c.id, { coverItemId: item }),
      item ? `Set the cover of ${displayName(c)}` : `Removed the cover of ${displayName(c)}`,
    );

  const nest = (c: Collection, parent: Collection | null) =>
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
    );

  const move = async (c: Collection, shown: readonly Collection[], toIndex: number) => {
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
      if (r.undo) toast(`Moved ${displayName(c)}`, r.undo);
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
  };

  const saveHere = async (c: Collection | null) => {
    if (!store) return;
    try {
      const { undo } = await store.saveHere(c?.id ?? null);
      if (undo) toast(savesWords(c && displayName(c)), undo);
    } catch (e) {
      toast(`Could not change where new items go: ${message(e)}`);
    }
  };

  const hide = async (c: Collection, all: readonly Collection[]) => {
    const inside = withChildren(all, c.id).filter((x) => x.id !== c.id);
    try {
      const r = await withOptimisticCollections(
        store,
        (list) => list.filter((x) => x.id !== c.id && x.parentId !== c.id),
        () => hideCollection(client, c.id),
      );
      if (r.undo) toast(hidWords(c, inside, r), r.undo);
    } catch (e) {
      toast(`Could not hide the collection: ${message(e)}`);
    }
  };

  const unhide = (c: Collection) =>
    change(
      "Could not unhide the collection",
      null,
      () => unhideCollection(client, c.id),
      `${displayName(c)} is back where it was`,
    );

  const remove = (c: Collection, all: readonly Collection[]) => {
    const inside = withChildren(all, c.id).filter((x) => x.id !== c.id && !x.hiddenAt);
    const name = displayName(c);
    // Collections inside it go too (collections.delete): say so, and Undo brings all back. One that is
    // hidden itself stays hidden.
    const done =
      inside.length === 0
        ? `Deleted the collection ${name}`
        : inside.length === 1
          ? `Deleted the collection ${name} and ${displayName(inside[0] as Collection)} inside it`
          : `Deleted the collection ${name} and the ${inside.length} collections inside it`;
    // New items went to one of them: this says it, so the notice that stands for others' does not.
    const { savesTo } = store?.getSnapshot() ?? {};
    // Its items are in no collection then, or in those in sight.
    const comes = store?.getSnapshot().hidden.some((x) => x.id === c.id) && c.itemCount > 0;
    const stays = store?.getSnapshot().hidden.filter((x) => x.parentId === c.id && x.hiddenAt);
    const said = [done, comes ? "Its items are in sight again" : "", stayHiddenWords(stays ?? [])]
      .filter(Boolean)
      .join(". ");
    const ends = store && savesTo && [c, ...inside].some((x) => x.id === savesTo);
    if (ends) store.savesEndSaid = savesTo;
    return change(
      "Could not delete the collection",
      (list) => list.filter((x) => x.id !== c.id && x.parentId !== c.id),
      () => deleteCollection(client, c.id),
      ends ? `${said}. ${savesWords(null)}` : said,
    );
  };

  return {
    create,
    createWith,
    rename,
    setColor,
    setCover,
    nest,
    move,
    saveHere,
    hide,
    unhide,
    remove,
  };
}
