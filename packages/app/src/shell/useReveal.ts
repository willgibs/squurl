// Shows saves where they are: at once when the grid that shows holds them, else by going to the view
// that does and waiting for it to load.
import type { Item, ItemID } from "@squurl/api/types";
import { type RefObject, useEffect, useRef } from "react";
import { type GridHandle, Selection } from "../grid/index.ts";
import { useEvent } from "./hooks.ts";
import type { Stacks } from "./useLibraryRows.ts";
import type { LibraryView, Reveal } from "./useLibraryView.ts";
import type { SampleRun } from "./useSampleLibrary.ts";
import { NO_SEARCH, type ViewSearch } from "./useSearchConditions.tsx";
import type { ViewId } from "./views.ts";

/**
 * How long a save to show is waited for after rows came without it, ms. A change from before it can be
 * read first, and the rows with it follow; one that comes much later was not what was asked for.
 */
const FOLLOWS_WITHIN_MS = 2000;

export interface Revealer {
  /** Opens a save from its card: in the view that shows if it is there, else in All. */
  openSave(id: ItemID): void;
  /** Shows saves of the person's own in `at`, all of them or a search; the samples go first. */
  showOwn(at: ViewId, what: Reveal, search?: ViewSearch): void;
  /** The view has loaded and is drawn: what waited for it is done. */
  onLoaded(): void;
}

export function useReveal(o: {
  view: LibraryView;
  /** The grid's rows are the view's own, not still those of the one before it. */
  isHere: boolean;
  stacks: Stacks;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  samples: SampleRun;
  /** The focused view on a save, or its step to it when it is open. */
  open(id: ItemID): void;
}): Revealer {
  const { view, isHere, stacks, grid, samples } = o;
  /** Does it in the grid as it is; false, and nothing done, when the save to open or show is not there. */
  const reveal = (what: Reveal): boolean => {
    const ctl = grid.current?.controller;
    if (!ctl) return false;
    const id = what.open ?? what.show;
    // It may wait above the view (`letIn`), or the inside of a stack may show, without it.
    const isAway = () =>
      [id, ...(what.select ?? [])].some((one) => one !== undefined && ctl.rows.indexOf(one) < 0);
    if (isAway()) ctl.letIn();
    if (isAway()) stacks.close();
    // On a stack only the picture on top is to be seen.
    if (id !== undefined) stacks.open(id);
    if (id !== undefined) {
      const at = ctl.rows.indexOf(id);
      if (at < 0) return false;
      if (what.show) ctl.click(at, { toggle: false, shift: false });
      ctl.setFocus(at, { scroll: true, domFocus: true });
      if (what.open) requestAnimationFrame(() => open(id));
    }
    if (what.select?.length) ctl.setSelection(Selection.of(what.select));
    return true;
  };
  const inLibrary = view.mode === "library";

  // Called from toasts, the palette and the host, which keep the function they were given.
  const open = useEvent(o.open);
  const openSave = useEvent((id: ItemID) => {
    if (inLibrary && reveal({ open: id })) return;
    view.go({ view: "all", search: NO_SEARCH, reveal: { open: id } });
  });
  const showOwn = useEvent((at: ViewId, what: Reveal, search?: ViewSearch) => {
    if (!search && !samples.session && inLibrary && view.view === at && reveal(what)) return;
    samples.leave();
    view.go({ view: at, search: search ?? NO_SEARCH, reveal: what });
  });
  const missed = useRef<{ what: Reveal; until: number } | null>(null);
  const onLoaded = () => {
    const what = isHere ? view.toReveal() : null;
    if (!what) return;
    const before = missed.current?.what === what ? missed.current : null;
    if (before && performance.now() > before.until) return view.revealed();
    if (reveal(what)) return view.revealed();
    if (before) return;
    missed.current = { what, until: performance.now() + FOLLOWS_WITHIN_MS };
    // The save to show may have gone meanwhile; the others are selected all the same.
    if (what.select) reveal({ select: what.select });
  };
  // The view that was gone to showed already, and took the save in before this was drawn: it has
  // nothing more to tell of.
  const look = useEvent(() => {
    const what = isHere ? view.toReveal() : null;
    if (what && reveal(what)) view.revealed();
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each visit.
  useEffect(() => look(), [view.visits]);
  return { openSave, showOwn, onLoaded };
}
