// A collection's mark: one picture from it (`CollectionPictures`), wherever its name is drawn with
// one, the sidebar first. A mark asks for its picture only while it is in sight.
import type { CollectionID, Item } from "@squurl/api/types";
import type { CollectionPictures, SearchPictures } from "@squurl/data";
import { Icon, PictureMark } from "@squurl/ui";
import { Layers } from "lucide-react";
import {
  createContext,
  type ReactElement,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { roomOn } from "../grid/tile.ts";
import type { MediaUse } from "../host.ts";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";

export const hex = (c: number): string => `#${c.toString(16).padStart(6, "0")}`;

export interface CollectionPicturesValue {
  /** Null until the library's store is there. */
  pictures: CollectionPictures | null;
  /** The pictures of the kept searches. */
  searches: SearchPictures | null;
  mediaOf(item: Item, use: MediaUse): string | undefined;
}

/** The pictures of the library the shell shows. */
export const CollectionPicturesContext = createContext<CollectionPicturesValue>({
  pictures: null,
  searches: null,
  mediaOf: () => undefined,
});

const EMPTY = <Icon icon={Layers} size={16} />;

/** Gives the pictures their picks of earlier launches, before a mark asks, and keeps the new ones. */
export function useKeptPicks(
  pictures: CollectionPictures | null,
  searches: SearchPictures | null,
  libraryId: string | undefined,
): void {
  const [kept, keep] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.collectionMarks, libraryId ?? "none"), [libraryId]),
  );
  const [seen, see] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.searchMarks, libraryId ?? "none"), [libraryId]),
  );
  const start = useEffectEvent(() => pictures?.remember(kept, keep));
  const startSearches = useEffectEvent(() => searches?.remember(seen, see));
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each library, before its marks ask.
  useLayoutEffect(() => {
    if (libraryId) start();
  }, [pictures, libraryId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above.
  useEffect(() => {
    if (libraryId) startSearches();
  }, [searches, libraryId]);
}

export const nothing = () => () => {};

/** How far past a list's edge a mark counts as in sight, so a scrolled row arrives with its picture. */
const NEAR = "240px 0px";
const watchers = new WeakMap<Element | Document, IntersectionObserver>();
const onSight = new WeakMap<Element, (inSight: boolean) => void>();

/** Calls `fn` as `el` comes into or near sight and leaves it; one observer for each list. */
export function watchSight(el: Element, fn: (inSight: boolean) => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    fn(true);
    return () => {};
  }
  const list = el.closest("[data-drop-scroll]");
  const root = list ?? el.ownerDocument;
  let io = watchers.get(root);
  if (!io) {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) onSight.get(e.target)?.(e.isIntersecting);
      },
      { root: list, rootMargin: NEAR },
    );
    watchers.set(root, io);
  }
  onSight.set(el, fn);
  io.observe(el);
  return () => {
    onSight.delete(el);
    io.unobserve(el);
  };
}

export function CollectionPicture({
  id,
  className,
}: {
  id: CollectionID;
  className?: string;
}): ReactElement {
  const { pictures, mediaOf } = useContext(CollectionPicturesContext);
  const read = useCallback(() => pictures?.get(id), [pictures, id]);
  const known = useSyncExternalStore(pictures?.subscribe ?? nothing, read, read);
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const mark = el.current;
    if (!pictures || !mark) return;
    // The stories' sign that something still loads: while the mark is in sight, or not known not to
    // be, and its picture is still to be read or read again.
    let near = true;
    const settling = () => mark.toggleAttribute("data-settling", near && !pictures.current(id));
    settling();
    let release: (() => void) | null = null;
    const stop = watchSight(mark, (inSight) => {
      near = inSight;
      release?.();
      release = inSight ? pictures.want(id) : null;
      settling();
    });
    const done = pictures.onReading(settling);
    return () => {
      stop();
      done();
      release?.();
    };
  }, [pictures, id]);
  const picture = typeof known === "object" ? known : undefined;
  const color = picture?.color ?? picture?.palette?.[0]?.color;
  return (
    <PictureMark
      ref={el}
      className={className}
      src={picture ? mediaOf(picture, "mark") : undefined}
      color={color === undefined ? undefined : hex(color)}
      pictureStyle={roomOn(color)}
      words={known === "words"}
      icon={known === "empty" ? EMPTY : undefined}
    />
  );
}
