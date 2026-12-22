import type { Item } from "@squurl/api/types";
import type { LibraryStore } from "@squurl/data";
import { useCallback } from "react";
import type { HostServices, MediaUse } from "../host.ts";
import type { CardSize } from "./views.ts";

/** An item's image for a use; `at` is the card size a card is drawn at. */
export type MediaOf = (item: Item, use: MediaUse, at?: CardSize) => string | undefined;

/** The host's addresses, each a new one (asked for again) once the item's media becomes ready. */
export function useMedia(host: HostServices, store: LibraryStore | null): MediaOf {
  return useCallback(
    (item, use, at) => withVersion(host.mediaUrl(item, use, at), store?.mediaVersion(item.id) ?? 0),
    [host, store],
  );
}

/** Adds `v=<version>` to an image address once the item's media has become ready. */
function withVersion(url: string | undefined, version: number): string | undefined {
  if (!url || version === 0 || /^(data|blob):/.test(url)) return url;
  const hash = url.indexOf("#");
  const [base, frag] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes("?") ? "&" : "?"}v=${version}${frag}`;
}
