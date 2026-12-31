import type { Item, ItemID } from "@squurl/api/types";
import type { LibraryStore } from "@squurl/data";
import { useCallback, useMemo } from "react";
import type { HostServices, LiftedUrl, MediaUse } from "../host.ts";
import type { CardSize } from "./views.ts";

/** An item's image for a use; `at` is the card size a card is drawn at. */
export type MediaOf = (item: Item, use: MediaUse, at?: CardSize) => string | undefined;

/** The host's addresses, each a new one (asked for again) once the item's media becomes ready. */
export function useMedia(
  host: Pick<HostServices, "mediaUrl">,
  store: LibraryStore | null,
): MediaOf {
  return useCallback(
    (item, use, at) => withVersion(host.mediaUrl(item, use, at), store?.mediaVersion(item.id) ?? 0),
    [host, store],
  );
}

/** The host's addresses of what is lifted out of pictures; undefined where it has none. */
export function useLifted(
  host: Pick<HostServices, "liftedUrl">,
  store: LibraryStore | null,
): LiftedUrl | undefined {
  return useMemo(() => {
    const { liftedUrl } = host;
    if (!liftedUrl) return undefined;
    return (item, lift, pixels) =>
      withVersion(liftedUrl(item, lift, pixels), store?.mediaVersion(item.id) ?? 0);
  }, [host, store]);
}

/** The host's pictures of a PDF's pages, new ones once its file has been read anew. */
export interface PageMedia {
  url: NonNullable<HostServices["pageUrl"]>;
  /** Goes up when a PDF's media has become ready again: its pages may be others. */
  version(id: ItemID): number;
}

export function usePageMedia(
  host: Pick<HostServices, "pageUrl">,
  store: LibraryStore | null,
): PageMedia | undefined {
  return useMemo(() => {
    const { pageUrl } = host;
    if (!pageUrl) return undefined;
    const version = (id: ItemID) => store?.mediaVersion(id) ?? 0;
    return {
      url: (item, page, ask) => withVersion(pageUrl(item, page, ask), version(item.id)),
      version,
    };
  }, [host, store]);
}

/** Adds `v=<version>` to an image address once the item's media has become ready. */
export function withVersion(url: string | undefined, version: number): string | undefined {
  if (!url || version === 0 || /^(data|blob):/.test(url)) return url;
  const hash = url.indexOf("#");
  const [base, frag] = hash < 0 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes("?") ? "&" : "?"}v=${version}${frag}`;
}
