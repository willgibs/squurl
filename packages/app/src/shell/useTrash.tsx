// Deleting forever, from the Trash: the question first, then a toast with no Undo. Nothing leaves
// the grid until the core has deleted it; then it leaves at once, before the grid's next read.
import type { Board, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { deleteForever, emptyTrash, type ItemQuery, PartialChangeError } from "@squurl/data";
import { type ReactElement, type RefObject, useCallback, useRef, useState } from "react";
import type { GridHandle } from "../grid/index.ts";
import { usePart } from "../lazy.ts";
import { itemName } from "./labels.ts";
import { deletedForever, errorText, notAllDeleted, plural } from "./messages.ts";
import { questionsPart } from "./parts.ts";
import type { TrashAsk } from "./Trash.tsx";
import type { GridSelection } from "./useSelection.ts";
import type { Toast } from "./useUndoLog.ts";

export interface TrashActions {
  /** Asks about the selection; `from` is the control pressed, which has the focus back on Cancel. */
  askDelete(from?: HTMLElement): void;
  askEmpty(from: HTMLElement): void;
  question: ReactElement | null;
}

export function useTrash(o: {
  client: CoreClient;
  items: ItemQuery | null;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  selection: GridSelection;
  toast: Toast;
  /** How many saves the Trash holds. */
  count: number;
  /** The boards in it: Empty Trash takes them too. */
  boards: readonly Board[];
  /** Where the focus goes once the Trash is empty: its grid has nothing left to show it on. */
  focusWhenEmpty(): HTMLElement | null | undefined;
}): TrashActions {
  const { client, items, grid, selection, toast, count, boards } = o;
  const [ask, setAsk] = useState<TrashAsk | null>(null);
  const Questions = usePart(questionsPart, ask !== null);
  const opener = useRef<HTMLElement | null>(null);
  const emptied = useRef(false);

  const leave = (ids: readonly ItemID[]) => {
    if (items && ids.length > 0) items.commit(items.removeOptimistic(ids));
  };
  const answer = async (a: TrashAsk) => {
    try {
      if (a.kind === "empty") {
        const deleted = await emptyTrash(client);
        leave(items?.rows().map((r) => r[0]) ?? []);
        // `items.emptyTrash` leaves the boards.
        const ids = boards.map((b) => b.id);
        const gone = ids.length ? (await client.call("boards.deleteForever", { ids })).deleted : 0;
        toast(deletedForever(deleted, gone));
      } else {
        const r = await deleteForever(client, a.ids);
        leave(r.deletedIds);
        toast(deletedForever(r.deleted));
      }
    } catch (e) {
      if (e instanceof PartialChangeError) leave(e.doneIds);
      // The core deletes in parts, so some may be gone, whichever command failed.
      const left = await client.call("library.info", {}).then(
        (info) => info.trashCount,
        () => null,
      );
      if (left === count) {
        const what =
          a.kind === "empty" ? "empty the Trash" : `delete ${plural(a.ids.length, "item")}`;
        toast(`Could not ${what}: ${errorText(e)}`);
      } else if (left === null) {
        toast(`Not everything could be deleted: ${errorText(e)}`);
      } else if (a.kind === "empty") {
        toast(notAllDeleted({ items: left, boards: boards.length }));
      } else toast(notAllDeleted());
    }
  };

  const selected = selection.ids;
  const askDelete = useCallback(
    (from?: HTMLElement) => {
      const ids = selected();
      if (ids.length === 0) return;
      const one = ids.length === 1 ? ids[0] : undefined;
      const rec = one ? grid.current?.controller.records?.get(one) : undefined;
      opener.current = from ?? null;
      const name = rec ? itemName(rec) : "";
      setAsk({ kind: "delete", ids, ...(name ? { title: name } : {}) });
    },
    [selected, grid],
  );

  return {
    askDelete,
    askEmpty: (from) => {
      opener.current = from;
      setAsk({ kind: "empty", count, boards: boards.length });
    },
    question: Questions ? (
      <Questions.TrashQuestion
        ask={ask}
        onConfirm={(a) => {
          emptied.current = a.kind === "empty" || a.ids.length >= count;
          void answer(a);
        }}
        onClose={() => setAsk(null)}
        focusAfter={(answered) => {
          const from = opener.current;
          if (!answered && from?.isConnected) return from;
          const place = o.focusWhenEmpty();
          if (answered && emptied.current && place) return place;
          grid.current?.focus();
          return false;
        }}
      />
    ) : null,
  };
}
