// Deleting forever, from the Trash: the question first, then a toast with no Undo. Nothing leaves
// the grid until the core has deleted it. What an answer does is in deleting.ts, which comes with
// the question.
import type { Board, Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ItemQuery } from "@squurl/data";
import { type ReactElement, type RefObject, useCallback, useRef, useState } from "react";
import type { GridHandle } from "../grid/index.ts";
import { usePart } from "../lazy.ts";
import type { Deleting } from "./deleting.ts";
import { itemName } from "./labels.ts";
import { smallPart } from "./parts.ts";
import type { TrashAsk } from "./Trash.tsx";
import type { GridSelection } from "./useSelection.ts";
import type { Toast } from "./useUndoLog.ts";

export interface TrashActions {
  /** Asks about the selection; `from` is the control pressed, which has the focus back on Cancel. */
  askDelete(from?: HTMLElement): void;
  askEmpty(from: HTMLElement): void;
  question: ReactElement | null;
  /**
   * What the Trash's line says in place of its own words while a long deletion is under way, by
   * how many items the Trash holds now; null when none is.
   */
  deleting: Deleting["words"] | null;
}

export function useTrash(o: {
  client: CoreClient;
  items: ItemQuery | null;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  selection: GridSelection;
  toast: Toast;
  announce(text: string): void;
  /** How many saves the Trash holds. */
  count: number;
  /** The boards in it: Empty Trash takes them too. */
  boards: readonly Board[];
  /** Where the focus goes once the Trash is empty: its grid has nothing left to show it on. */
  focusWhenEmpty(): HTMLElement | null | undefined;
}): TrashActions {
  const { client, items, grid, selection, toast, announce, count, boards } = o;
  const [ask, setAsk] = useState<TrashAsk | null>(null);
  const Small = usePart(smallPart, ask !== null);
  const opener = useRef<HTMLElement | null>(null);
  const emptied = useRef(false);
  const [deleting, setDeleting] = useState<Deleting | null>(null);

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
    question: Small ? (
      <Small.TrashQuestion
        ask={ask}
        onConfirm={(a) => {
          emptied.current = a.kind === "empty" || a.ids.length >= count;
          void Small.answerTrash(a, {
            client,
            items,
            count,
            boards,
            toast,
            announce,
            // One in the samples ends nothing of the person's own library.
            show: (on, next) => setDeleting((was) => (next || was?.on === on ? next : was)),
          });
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
    deleting: deleting?.on === client ? deleting.words : null,
  };
}
