// Pictures that came by themselves, from a watched folder or the iPhone: one quiet toast per run
// (arrivals.ts), with Show. What arrived while Squurl was closed is said once as the library opens,
// from the counts kept at the last look.
import type { CollectionID, CollectionRef, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { PREFERENCES, perLibrary, usePreference } from "../preferences.ts";
import { arrivedWhileClosed, createArrivalRun, seenCounts } from "./arrivals.ts";
import type { Toasts, UndoLog } from "./useUndoLog.ts";

/** Draws nothing: it stands in the window from just after the first screen (after.ts). */
export function ArrivalNotices(o: {
  /** The person's own library: nothing arrives in the samples. */
  real: CoreClient;
  /** Its id, once it is open and while it shows. */
  ownId: string | undefined;
  toasts: Toasts;
  undo: UndoLog;
  /** Where new items go in that library, while it is not the Inbox. */
  into: CollectionRef | null;
  /** Show: a collection, or the Inbox, with these selected (none for what arrived while Squurl was closed). */
  onShow(ids: readonly ItemID[], into: CollectionID | null): void;
}): null {
  const { real, ownId, toasts, undo } = o;
  // Kept while the samples show in its place: what arrives meanwhile is still said.
  const [libraryId, setLibraryId] = useState(ownId);
  if (ownId && ownId !== libraryId) setLibraryId(ownId);
  const [stored, store] = usePreference(
    useMemo(() => perLibrary(PREFERENCES.arrivalsSeen, libraryId ?? "none"), [libraryId]),
  );
  // What was last read or written: two arrivals can be said before the next render.
  const seen = useRef(stored);
  seen.current = stored;
  const keep = useEffectEvent((counts: Record<string, number>) => {
    seen.current = counts;
    store(counts);
  });
  const show = useEffectEvent(o.onShow);
  const place = useEffectEvent(() => o.into ?? undefined);
  const { offering, onOfferGone } = undo;

  useEffect(() => {
    if (!libraryId) return;
    let live = true;
    // Each folder's arrivals not yet said by a toast; the kept counts take them when one is shown
    // (an arrival gathered while the page is hidden, or waiting behind an Undo toast, is unseen).
    let unsaid: Record<string, number> = {};
    const said = () => {
      const add = Object.entries(unsaid);
      unsaid = {};
      if (!seen.current || add.length === 0) return;
      const next = { ...seen.current };
      for (const [id, n] of add) next[id] = (next[id] ?? 0) + n;
      keep(next);
    };
    const run = createArrivalRun({
      visible: () => document.visibilityState !== "hidden",
      // An Undo toast of the person's own goes first.
      waiting: offering,
      show: (id, title, onShow, gone) => {
        // Show acts once (a double click opens the Inbox once) and the toast then goes.
        let shown = false;
        toasts.add({
          id,
          title,
          actionProps: {
            children: "Show",
            onClick: () => {
              if (shown) return;
              shown = true;
              toasts.close(id);
              onShow();
            },
          },
          onClose: gone,
        });
        said();
      },
      open: (ids, into) => show(ids, into),
    });
    const look = async () => {
      const r = await real.call("inbox.folders", {}).catch(() => null);
      if (!r || !live) return;
      const n = arrivedWhileClosed(r.folders, seen.current);
      // The look's counts hold every arrival so far, said or not.
      unsaid = {};
      keep(seenCounts(r.folders));
      if (n) run.closed(n, place());
    };
    void look();
    const offs = [
      real.subscribe((e) => {
        if (e.event !== "inbox.arrived") return;
        // The event's `count` moves the folder's `added` by as much (both count a file already in
        // the library), so the kept count moves by it once the toast says it: no read is added to
        // Settings' own.
        unsaid[e.folderId] = (unsaid[e.folderId] ?? 0) + e.count;
        run.arrived(e);
      }),
      onOfferGone(run.flush),
    ];
    const seenAgain = () => run.flush();
    document.addEventListener("visibilitychange", seenAgain);
    return () => {
      live = false;
      for (const off of offs) off();
      document.removeEventListener("visibilitychange", seenAgain);
    };
  }, [real, libraryId, toasts, offering, onOfferGone]);
  return null;
}
