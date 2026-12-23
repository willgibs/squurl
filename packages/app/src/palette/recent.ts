// What the person opened last in a library, for the palette before anything is typed: collections,
// boards and items, the newest first. Ids alone and few of them, kept on this Mac as the recent
// searches are and cleared with them: no times, no counts, and no command answers them.
import { useCallback, useEffect, useMemo, useRef } from "react";
import { PREFERENCES, perLibrary, RECENT_OPENED_MAX, useRecents } from "../preferences.ts";

const isItem = (id: string | undefined) => id?.startsWith("itm_") ?? false;

/**
 * `list` with `id` opened last. A step from one item to the next puts it in the other's place, so
 * that looking through forty pictures does not push everything else off.
 */
export function openedLast(
  list: readonly string[],
  id: string,
  stepped = false,
): readonly string[] {
  if (list[0] === id) return list;
  const before = stepped && isItem(id) && isItem(list[0]) ? list.slice(1) : list;
  return [id, ...before.filter((x) => x !== id)].slice(0, RECENT_OPENED_MAX);
}

export interface Recent {
  /** Opened last, without what is on screen. */
  ids: readonly string[];
  forget(): void;
  /** What opens next is gone to, not stepped to: the item it is opened from stays in the list. */
  leap(): void;
}

export function useRecent(o: {
  libraryId: string | undefined;
  /** False for the samples: what is opened there is known for the run alone. */
  keep: boolean;
  /** What is open on screen now; null for nothing, or for what is not to be noted. */
  now: string | null;
}): Recent {
  const { libraryId, now } = o;
  const [list, set] = useRecents(
    useMemo(() => perLibrary(PREFERENCES.recentOpened, libraryId ?? "none"), [libraryId]),
    o.keep,
  );
  const last = useRef<string | null>(null);
  const leapt = useRef(false);
  useEffect(() => {
    const stepped = isItem(last.current ?? undefined) && !leapt.current;
    if (last.current !== now) leapt.current = false;
    last.current = now;
    if (!now || !libraryId) return;
    const next = openedLast(list, now, stepped);
    if (next !== list) set(next);
  }, [now, libraryId, list, set]);
  const ids = useMemo(() => list.filter((id) => id !== now), [list, now]);
  const forget = useCallback(() => set([]), [set]);
  const leap = useCallback(() => {
    leapt.current = true;
  }, []);
  return useMemo(() => ({ ids, forget, leap }), [ids, forget, leap]);
}
