import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { removeTag } from "@squurl/data";
import { useCallback, useMemo } from "react";
import { displayName } from "../collections/names.ts";
import type { InspectorProps } from "./Inspector.tsx";
import type { InspectorEdits } from "./InspectorFiling.tsx";
import { tagName } from "./labels.ts";
import { errorText } from "./messages.ts";
import type { BarAction } from "./SelectionBar.tsx";
import type { Stage } from "./useStage.ts";
import type { Toast } from "./useUndoLog.ts";

/** What can be changed about the save on the stage. */
export interface SaveEdits extends Pick<InspectorProps, "onRename" | "onNote"> {
  edits: InspectorEdits;
}

/**
 * The changes made to the one save on the stage: its title, its note, its tags and its
 * collections. Each says so with its Undo, as the selection bar's do, resolves once the stage has
 * the record as the core now holds it, and rejects when the core refused it.
 */
export function useSaveEdits(o: {
  client: CoreClient;
  stage: Stage;
  toast: Toast;
  /** The selection's own actions, on some saves; false when refused. */
  act(action: BarAction, ids: ItemID[]): Promise<boolean>;
  /** Asks for the name of a new collection for these saves. */
  newCollectionFor(ids: ItemID[]): void;
  manageTags(): void;
}): SaveEdits {
  const { client, toast, act, newCollectionFor, manageTags } = o;
  const { id, take } = o.stage;

  const update = useCallback(
    async (change: { title?: string | null; note?: string | null }, done: string, not: string) => {
      if (!id) return;
      try {
        const r = await client.call("items.update", { id, ...change });
        take(r.item.id, r.item);
        toast(done, r.activityId ? [r.activityId] : []);
      } catch (e) {
        toast(`${not}: ${errorText(e)}`);
        throw e;
      }
    },
    [client, id, toast, take],
  );
  const onRename = useCallback(
    (title: string) =>
      update({ title: title === "" ? null : title }, "Renamed", "Could not rename"),
    [update],
  );
  const onNote = useCallback(
    (note: string | null) =>
      update(
        { note },
        note === null ? "Removed the note" : "Saved the note",
        "Could not save the note",
      ),
    [update],
  );

  const edits = useMemo<InspectorEdits>(() => {
    const run = async (change: (on: ItemID) => Promise<boolean>) => {
      if (!id) return;
      const ok = await change(id);
      const r = await client.call("items.get", { ids: [id] }).catch(() => null);
      if (r) take(id, r.items[0] ?? null);
      if (!ok) throw new Error("refused");
    };
    return {
      addTag: (name) => run((on) => act({ kind: "tag", name }, [on])),
      removeTag: (tag) =>
        run(async (on) => {
          try {
            const r = await removeTag(client, tag.id, [on]);
            toast(`Removed the tag “${tagName(tag)}”`, r.activityIds);
            return true;
          } catch (e) {
            toast(`Could not remove the tag “${tagName(tag)}”: ${errorText(e)}`);
            return false;
          }
        }),
      addToCollection: (c) =>
        run((on) => act({ kind: "collection", id: c.id, name: displayName(c) }, [on])),
      removeFromCollection: (c) =>
        run((on) => act({ kind: "uncollect", id: c.id, name: displayName(c) }, [on])),
      newCollection: () => {
        if (id) newCollectionFor([id]);
      },
      manageTags,
    };
  }, [act, client, id, take, toast, newCollectionFor, manageTags]);

  return { onRename, onNote, edits };
}
