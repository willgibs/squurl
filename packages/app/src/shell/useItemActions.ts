import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { ItemQuery } from "@squurl/data";
import { useCallback } from "react";
import { doWith } from "./acts.ts";
import { doingPart } from "./parts.ts";
import type { BarAction } from "./SelectionBar.tsx";
import type { Toast } from "./useUndoLog.ts";

/**
 * Runs an action on some saves and says so in a toast with its Undo. Resolves true once the core
 * has made the change, false when it was refused (the toast says why).
 */
export type Act = (action: BarAction, ids: ItemID[]) => Promise<boolean>;

export interface ItemActOptions {
  client: CoreClient;
  /** The view's live query: what leaves the view leaves it at once. */
  items: ItemQuery | null;
  toast: Toast;
}

export function useItemActions({ client, items, toast }: ItemActOptions): Act {
  return useCallback(
    async (action, ids) =>
      ids.length > 0 &&
      (await doWith(doingPart, (d) => d.actOn({ client, items, toast }, action, ids))) === true,
    [client, items, toast],
  );
}
