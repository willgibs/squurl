// The collection that new items went to is gone, and this window did not delete it: that is said once,
// with where they go now. Which it was is kept, so that it is said also when it went with no window open.
import type { Collection } from "@squurl/api/types";
import type { LibraryStore } from "@squurl/data";
import { useEffect, useMemo } from "react";
import { displayName, savesWords } from "../collections/names.ts";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import type { Toast } from "./useUndoLog.ts";

/** Draws nothing: it stands in the window from just after the first screen (after.ts). */
export function SavesNotice(o: {
  library: LibraryStore | null;
  /** The library's id, once it is open; none for the samples. */
  libraryId: string;
  collections: readonly Collection[];
  savesTo: Collection | null;
  toast: Toast;
}): null {
  const { library, collections, savesTo, toast } = o;
  const [kept, keep] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.savesTo, o.libraryId), [o.libraryId]),
  );
  const [id, name] = [savesTo?.id, savesTo && displayName(savesTo)];
  useEffect(() => {
    if (!library) return;
    if (id && name) {
      library.savesEndSaid = null;
      if (kept?.id !== id || kept.name !== name) keep({ id, name });
      return;
    }
    if (!kept) return;
    keep(null);
    // Still there: somebody ended it, and that was said to them.
    if (collections.some((c) => c.id === kept.id) || library.savesEndSaid === kept.id) return;
    toast(`${kept.name} was deleted. ${savesWords(null)}`);
  }, [library, id, name, kept, keep, collections, toast]);
  return null;
}
