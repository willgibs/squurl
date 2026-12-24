import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { followItem, type LibraryStore } from "@squurl/data";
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
    return followItem(client, store, id, (now) => {
      if (!now || now.trashedAt) remove({ type: "like", id });
      else setItem(now);
    });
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
