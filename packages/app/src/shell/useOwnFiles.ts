// An empty library's first saves are shown from their own files until their thumbnails are made. The
// Mac makes a thumbnail after it has added the save, seconds after when it is busy, and says
// `media.ready` before that too (once it knows the size). So a card changes over only when its
// thumbnail has been drawn here once: it is never without a picture.
import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { LibraryStore } from "@squurl/data";
import { useCallback, useEffect, useState } from "react";
import type { HostServices } from "../host.ts";
import type { MediaOf } from "./media.ts";
import type { CardSize } from "./views.ts";

const NONE: ReadonlySet<ItemID> = new Set();

export interface OwnFiles {
  /** The host's pictures, but these saves' own files for their cards. */
  mediaOf: MediaOf;
  /** Which saves; it replaces those before. */
  show(ids: Iterable<ItemID>): void;
}

export function useOwnFiles(o: {
  client: CoreClient;
  host: HostServices;
  store: LibraryStore | null;
  mediaOf: MediaOf;
  size: CardSize;
}): OwnFiles {
  const { client, host, store, mediaOf: hostMedia, size } = o;
  const [own, setOwn] = useState(NONE);
  const show = useCallback((ids: Iterable<ItemID>) => setOwn(new Set(ids)), []);

  useEffect(() => {
    if (!store || own.size === 0) return;
    let live = true;
    const saves = client.call("items.get", { ids: [...own] }).catch(() => ({ items: [] }));
    const look = async (id: ItemID) => {
      const item = (await saves).items.find((save) => save.id === id);
      const version = store.mediaVersion(id);
      const src = item && hostMedia(item, "card", size);
      if (!live || !src) return;
      const img = new Image();
      img.src = src;
      try {
        await img.decode();
      } catch {
        return; // Not made yet: another `media.ready` follows when it is.
      }
      // Announced again meanwhile: its address has changed, and that one is being looked at.
      if (!live || store.mediaVersion(id) !== version) return;
      setOwn((ids) => new Set([...ids].filter((other) => other !== id)));
    };
    for (const id of own) void look(id);
    const off = store.onItemsChanged(({ media, truncated, itemIds }) => {
      if (media) for (const id of own) if (truncated || itemIds.includes(id)) void look(id);
    });
    return () => {
      live = false;
      off();
    };
  }, [client, store, own, hostMedia, size]);

  const mediaOf = useCallback<MediaOf>(
    // Always at the same address, so no `media.ready` loads it again.
    (item, use, at) =>
      use === "card" && own.has(item.id) ? host.mediaUrl(item, "focus") : hostMedia(item, use, at),
    [host, hostMedia, own],
  );
  return { mediaOf, show };
}
