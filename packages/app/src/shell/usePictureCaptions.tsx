// The grid's side of the picture-text caption (round 11, board 3, w8): the cards on screen are
// asked about once the search's words are in, and a card found only by its picture's text
// carries the caption at rest. The grid never waits for it.
import type { ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { FoundWords, LibraryStore, PictureTextMatches } from "@squurl/data";
import { Icon } from "@squurl/ui";
import { Type } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { GridNote } from "../grid/MasonryGrid.tsx";
import { usePart } from "../lazy.ts";
import { smallPart } from "./parts.ts";

const EMPTY: ReadonlyMap<ItemID, FoundWords> = new Map();
const none = () => () => {};

export function usePictureCaptions(
  client: CoreClient,
  /** The words of the grid's query (`filter.text`), "" without words. */
  text: string,
  library: LibraryStore | null,
): {
  noteOf(id: ItemID): GridNote | null;
  onVisibleIds(ids: readonly ItemID[]): void;
  /** The page of a PDF that its card quotes. */
  foundOn(id: ItemID): number | undefined;
} {
  const [store, setStore] = useState<PictureTextMatches | null>(null);
  // Nothing of it is needed until something is searched for.
  const Small = usePart(smallPart, text !== "");
  const Matches = Small?.PictureTextMatches;
  useEffect(() => {
    if (!Matches) return;
    const s = new Matches(client);
    setStore(s);
    return () => s.dispose();
  }, [client, Matches]);
  const snippets = useSyncExternalStore(
    store ? store.subscribe : none,
    store ? store.getSnapshot : () => EMPTY,
  );
  const onScreen = useRef<readonly ItemID[]>([]);
  // New words ask nothing yet: the grid's new result tells its own cards once it has arrived.
  useEffect(() => {
    store?.setText(text);
  }, [store, text]);
  // The cards the grid told before the store existed.
  useEffect(() => {
    store?.want(onScreen.current);
  }, [store]);
  useEffect(() => library?.onItemsChanged((c) => store?.follow(c)), [library, store]);
  const onVisibleIds = useCallback(
    (ids: readonly ItemID[]) => {
      onScreen.current = ids.filter(Boolean);
      store?.want(onScreen.current);
    },
    [store],
  );
  // One note per snippet, kept while the answers stand, so a card redraws only when its own changes.
  const notes = useMemo(() => {
    const out = new Map<ItemID, GridNote>();
    if (!Small) return out;
    for (const [id, { snippet, page }] of snippets) {
      const label = Small.pictureCaption(snippet, page);
      if (!label) continue;
      out.set(id, {
        label,
        content: (
          <>
            {page ? null : <Icon icon={Type} size={14} />}
            <Small.PictureCaption snippet={snippet} search={text} page={page} />
          </>
        ),
      });
    }
    return out;
  }, [Small, snippets, text]);
  const noteOf = useCallback(
    (id: ItemID) => (text ? (notes.get(id) ?? null) : null),
    [notes, text],
  );
  const foundOn = useCallback((id: ItemID) => snippets.get(id)?.page, [snippets]);
  return { noteOf, onVisibleIds, foundOn };
}
