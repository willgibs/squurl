import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type RefObject, useCallback, useState } from "react";
import { LEAST, MOST } from "../compare/comparing.ts";
import type { GridHandle, Selection } from "../grid/index.ts";

export interface GridSelection {
  /** How many saves are selected. */
  count: number;
  /** The selected save, when it is one. */
  sole: ItemID | null;
  /** The selected saves while they are two to four, as many as can be compared. */
  few: readonly ItemID[];
  /** The ids selected, as of the call. */
  ids(): ItemID[];
  idsIn(selection: Selection<ItemID>): ItemID[];
  clear(): void;
  /**
   * The records of some saves: the grid's, and those it lacks or that have changed since read from
   * the core (`items.get`, whose limit the caller keeps). A save that cannot be read is left out of the map, and a read that
   * fails is handed to `failed`.
   */
  records(
    ids: readonly ItemID[],
    failed?: (e: unknown) => void,
  ): Promise<ReadonlyMap<ItemID, Item>>;
  /** The grid's own report. */
  onChange(selection: Selection<ItemID>): void;
}

const NONE: readonly ItemID[] = [];

/** What is selected in the grid. The grid holds the selection; this mirrors what the window draws. */
export function useSelection(
  grid: RefObject<GridHandle<ItemID, Item> | null>,
  client: CoreClient,
  /** Called at every change, also one that nothing here is drawn for. */
  onAny?: () => void,
): GridSelection {
  const [now, setNow] = useState<Pick<GridSelection, "count" | "sole" | "few">>({
    count: 0,
    sole: null,
    few: NONE,
  });
  const idsIn = useCallback(
    (s: Selection<ItemID>): ItemID[] => {
      const ctl = grid.current?.controller;
      if (!ctl) return [];
      return s.all ? s.toArray(ctl.rows.ids()) : s.toArray(s.set);
    },
    [grid],
  );
  const ids = useCallback(
    () => (grid.current ? idsIn(grid.current.controller.selection) : []),
    [grid, idsIn],
  );
  const clear = useCallback(() => grid.current?.controller.clearSelection(), [grid]);
  const records = useCallback<GridSelection["records"]>(
    async (of, failed) => {
      const cached = grid.current?.controller.records;
      const out = new Map<ItemID, Item>();
      const missing: ItemID[] = [];
      for (const id of of) {
        const r = cached?.current(id);
        if (r) out.set(id, r);
        else missing.push(id);
      }
      if (missing.length) {
        const r = await client.call("items.get", { ids: missing }).catch((e: unknown) => {
          failed?.(e);
          return null;
        });
        for (const item of r?.items ?? []) out.set(item.id, item);
      }
      return out;
    },
    [grid, client],
  );
  const onChange = useCallback(
    (s: Selection<ItemID>) => {
      onAny?.();
      const count = s.size(grid.current?.controller.total ?? 0);
      const sole = count === 1 ? (idsIn(s)[0] ?? null) : null;
      const few = count >= LEAST && count <= MOST ? idsIn(s) : NONE;
      setNow((was) =>
        was.count === count && was.sole === sole && few.every((id, i) => id === was.few[i])
          ? was
          : { count, sole, few },
      );
    },
    [grid, idsIn, onAny],
  );
  return { ...now, ids, idsIn, clear, records, onChange };
}
