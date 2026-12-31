// The window's keys. Two listeners: one that takes a key before the grid sees it (the stage, Quick
// Look), and one for what nothing else took. A page over the window has its keys asked for in the
// first, as the stage has. Neither hears a held Escape again (useOneEscape.ts).
import type { Collection, Item, ItemID } from "@squurl/api/types";
import type { BoardView } from "@squurl/canvas";
import { modalOpen } from "@squurl/ui";
import { type RefObject, useEffect, useEffectEvent } from "react";
import type { GridHandle } from "../grid/index.ts";
import type { RediscoverPlace } from "../rediscover/useRediscover.ts";
import type { Sort } from "../sort/useSort.ts";
import { isMeta, isTextField, take } from "./keys.ts";
import { boardPart, sortPart, stagePart } from "./parts.ts";
import type { Comparison } from "./useCompare.ts";
import type { EverythingState } from "./useEverything.ts";
import type { FileCommands } from "./useFileCommands.ts";
import type { InspectorPlacing } from "./useInspectorPlace.ts";
import type { Stacks } from "./useLibraryRows.ts";
import type { LibraryView } from "./useLibraryView.ts";
import { useOneEscape } from "./useOneEscape.ts";
import type { GridSelection } from "./useSelection.ts";
import type { Stage } from "./useStage.ts";
import { MODES, type Mode } from "./views.ts";
import { partKey } from "./windowParts.ts";

/** P by its place. */
const P = 80;

export function useShellKeys(o: {
  view: LibraryView;
  stage: Stage;
  rediscover: RediscoverPlace;
  sort: Sort;
  collections: readonly Collection[];
  inspector: InspectorPlacing;
  /** Whether the focused control was reached by keyboard (useInputKind.ts). */
  focusByKey: RefObject<boolean>;
  grid: RefObject<GridHandle<ItemID, Item> | null>;
  selection: GridSelection;
  stacks: Stacks;
  fileCommands: FileCommands;
  /** No library is open: only what is over the window has keys. */
  closed: boolean;
  /** Goes to a mode as the switcher does. */
  showMode(to: Mode): void;
  newCollection(): void;
  /** A new board: of what is selected, or empty. */
  newBoard(): void;
  /** The board that is open, or null. */
  board: {
    view: RefObject<BoardView | null>;
    tidy: RefObject<(() => void) | null>;
    close(): void;
  } | null;
  /** Everything in the view at once, and the steps of size that lead there. */
  everything: EverythingState;
  /** What is chosen, looked at together. */
  compare: Comparison;
  /** Plays what the grid shows; undefined where there is nothing to play. */
  play: (() => void) | undefined;
  /** Goes to the library with the focus in its search field. */
  searchLibrary(): void;
  /** Keeps the search that is on; null where the library is not what the keys act on. */
  keepSearch: (() => void) | null;
  undoLatest(): void;
  redoLatest(): void;
  /** Moves the selection to the Trash. */
  trash(): void;
}): void {
  const { view, stage, rediscover, grid, selection, fileCommands } = o;
  useOneEscape();

  const onCapture = useEffectEvent((e: KeyboardEvent) => {
    if (partKey(e) || modalOpen()) return;
    // One of those compared can be open over them: then the keys are the stage's.
    if (o.compare.handle.current?.key(e)) {
      take(e);
      return;
    }
    // The lens over a picture has its keys before the place the picture is shown in.
    if (stage.id !== null && stage.controls.current?.pickKey(e)) {
      take(e);
      return;
    }
    const { session } = o.sort;
    if (session) {
      sortPart.ready()?.sortKey(e, {
        session,
        collections: o.collections,
        stage,
        inspector: o.sort.inspector,
        focusByKey: o.focusByKey,
      });
      return;
    }
    if (rediscover.key(e)) {
      take(e);
      return;
    }
    if (stage.id !== null) {
      stagePart.ready()?.stageKey(e, { stage, inspector: o.inspector, focusByKey: o.focusByKey });
      return;
    }
    // Space in the grid is Quick Look where the host has it; Return still opens the save.
    const inGrid = (e.target as HTMLElement).closest?.(".sq-grid");
    if (e.key === " " && inGrid && fileCommands.toggleQuickLook) {
      take(e);
      fileCommands.toggleQuickLook();
    }
  });

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || modalOpen() || o.closed) return;
    // Control and Command together are the Mac's own keys (⌃⌘F is full screen), or the rail's.
    if (e.metaKey && e.ctrlKey) return;
    const t = e.target as HTMLElement;
    const key = e.key.toLowerCase();
    const meta = isMeta(e);
    const plainMeta = meta && !e.shiftKey && !e.altKey;
    if (plainMeta && ["1", "2", "3"].includes(e.key)) {
      // While the stage is open these keys are its own (zoom), never the modes behind.
      const mode = MODES[Number(e.key) - 1];
      if (stage.id === null && mode) o.showMode(mode.id);
      e.preventDefault();
      return;
    }
    if (plainMeta && key === "n") {
      // Not from inside a dialog or a menu: the new card would open behind it.
      // While a save is sorted it is a new collection for that save.
      if (o.sort.session) o.sort.session.choose("name");
      else if (!t.closest?.("[role='menu'], [role='dialog']")) o.newCollection();
      e.preventDefault();
      return;
    }
    if (meta && e.shiftKey && !e.altKey && key === "n") {
      if (!t.closest?.("[role='menu'], [role='dialog']") && !isTextField(t)) o.newBoard();
      e.preventDefault();
      return;
    }
    if (plainMeta && key === "s") {
      // Taken everywhere, or a browser would save the page.
      if (!e.repeat) o.keepSearch?.();
      e.preventDefault();
      return;
    }
    if (meta && !e.shiftKey && key === "f") {
      o.searchLibrary();
      e.preventDefault();
      return;
    }
    if (meta && e.shiftKey && !e.altKey && key === "r") {
      if (!t.closest?.("[role='menu']")) rediscover.open();
      e.preventDefault();
      return;
    }
    // The key that presents a board plays anything else. With Option, what it types is another letter.
    if (meta && e.altKey && !e.shiftKey && e.keyCode === P && !o.board) {
      if (!e.repeat && !t.closest?.("[role='menu'], [role='dialog']")) o.play?.();
      e.preventDefault();
      return;
    }
    if (isTextField(t)) return;
    if (o.board && stage.id === null) {
      const { view: board, tidy, close } = o.board;
      boardPart.ready()?.boardKey(e, {
        view: board.current,
        close,
        undo: o.undoLatest,
        redo: o.redoLatest,
        tidy: () => tidy.current?.(),
      });
      return;
    }
    // The stage and Rediscover are dialogs too, but the window's own: Cmd+Z still undoes there.
    const undoes = meta && !e.altKey && key === "z";
    // A toast is a dialog by role alone, and has the focus for a moment after its Undo is clicked.
    const inToast = undoes && t.closest?.(".sq-toast");
    if (!inToast && t.closest?.("[role='menu'], [role='dialog']:not(.sq-morph, .sq-rediscover)")) {
      // Inside a menu or a popover the keys that act on saves do nothing, and are taken so the
      // menu bar's Undo, Select All and Move to Trash do not act behind it either. A key a menu's
      // row shows has already run that row (MenuContent) and arrives taken.
      const onSaves =
        undoes ||
        (meta && !e.shiftKey && key === "a") ||
        (meta && (e.key === "Backspace" || e.key === "Delete"));
      if (onSaves) e.preventDefault();
      return;
    }
    // Always taken outside text fields, so the menu's Undo and Redo never reach WebKit's own for a
    // field that no longer has focus. A held key is one press: each undo here can be of thousands
    // of saves. (On a board, where one is a gesture, it goes on.)
    if (undoes) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.shiftKey) o.redoLatest();
      else o.undoLatest();
      return;
    }
    if (view.mode !== "library" || o.sort.session || rediscover.on) return;
    // As 0 shows all of an open picture, this shows all of the view.
    if (plainMeta && stage.id === null && key === "0") {
      if (!e.repeat) o.everything.choice?.toggle();
      e.preventDefault();
      return;
    }
    // Out and in as a pinch goes: "=" is the plus key without Shift.
    if (meta && !e.altKey && stage.id === null && ["-", "=", "+"].includes(e.key)) {
      o.everything.zoom(e.key === "-" ? -1 : 1);
      e.preventDefault();
      return;
    }
    // What is selected in the grid is out of sight: nothing acts on it there, and nothing else does in
    // the page's place. A browser would select the page's words, or leave the page with Backspace.
    if (o.everything.open) {
      if ((meta && key === "a") || e.key === "Backspace" || e.key === "Delete") e.preventDefault();
      return;
    }
    const some = selection.count > 0;
    if (meta && !e.shiftKey && key === "a") {
      grid.current?.controller.selectAll();
      e.preventDefault();
    } else if (
      plainMeta &&
      key === "c" &&
      fileCommands.copy &&
      some &&
      stage.id === null &&
      (document.getSelection()?.toString() ?? "") === ""
    ) {
      // Taken, so the menu bar's Copy is not sent too. A selection with no file copies nothing and
      // says nothing.
      e.preventDefault();
      fileCommands.copy();
    } else if ((e.key === "Backspace" || e.key === "Delete") && some && view.view !== "trash") {
      o.trash();
      e.preventDefault();
    } else if (key === "c" && !meta && !e.altKey && !e.shiftKey && o.compare.can) {
      if (!e.repeat) o.compare.start();
      e.preventDefault();
    } else if (e.key === "Escape" && some) {
      selection.clear();
      e.preventDefault();
    } else if (e.key === "Escape" && o.stacks.opened) {
      o.stacks.close();
      e.preventDefault();
    } else if (
      !meta &&
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) &&
      !t.closest?.("[role='toolbar'], nav")
    ) {
      // Arrows from outside the grid start in the grid.
      grid.current?.focus();
      if (grid.current?.controller.key(e)) e.preventDefault();
    }
  });

  useEffect(() => {
    const capture = (e: KeyboardEvent) => onCapture(e);
    const bubble = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", capture, { capture: true });
    window.addEventListener("keydown", bubble);
    return () => {
      window.removeEventListener("keydown", capture, { capture: true });
      window.removeEventListener("keydown", bubble);
    };
  }, []);
}
