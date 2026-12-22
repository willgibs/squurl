import type { Item, ItemID } from "@squurl/api/types";
import { type CoreClient, CoreError } from "@squurl/core-client";
import type { LibraryStore } from "@squurl/data";
import { useEffect, useMemo, useState } from "react";
import { cleanName, itemName } from "./labels.ts";
import type { MediaOf } from "./media.ts";
import type { ChipContext } from "./searchChip.tsx";
import type { SearchState } from "./useSearchConditions.tsx";

/**
 * The picture a "Like" chip stands for, as the chip shows it: its title and image. Trashed or
 * deleted meanwhile, the chip goes and the search goes on with what is left.
 */
export function useLikeChip(o: {
  client: CoreClient;
  store: LibraryStore | null;
  /** The picture's id, or null without a "Like" chip. */
  id: ItemID | null;
  mediaOf: MediaOf;
  remove: SearchState["remove"];
}): ChipContext["like"] {
  const { client, store, id, mediaOf, remove } = o;
  const [item, setItem] = useState<Item | null>(null);
  useEffect(() => {
    setItem(null);
    if (id === null) return;
    let live = true;
    const gone = () => {
      if (live) remove({ type: "like", id });
    };
    const read = () =>
      void client.call("items.get", { ids: [id] }).then(
        (r) => {
          const found = r.items[0];
          if (!live) return;
          if (!found || found.trashedAt) gone();
          else setItem(found);
        },
        (e) => {
          if (e instanceof CoreError && e.code === "NOT_FOUND") gone();
        },
      );
    read();
    const off = store?.onItemsChanged((c) => {
      if (c.truncated || c.itemIds.includes(id)) read();
    });
    return () => {
      live = false;
      off?.();
    };
  }, [client, store, id, remove]);
  return useMemo(
    () =>
      item
        ? {
            // Titles are untrusted (pages and agents write them): cleaned as every name is.
            title: cleanName(itemName(item)) || null,
            src: mediaOf(item, "card"),
            color:
              item.color == null
                ? "var(--sq-fill-control)"
                : `#${item.color.toString(16).padStart(6, "0")}`,
          }
        : null,
    [item, mediaOf],
  );
}
