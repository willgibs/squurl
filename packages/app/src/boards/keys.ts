// The window's keys while a board is open. The board itself has had each of them first and stopped
// what it takes (packages/canvas, keys.ts); what comes here was pressed on a control, on nothing,
// or means something to the window.
import type { BoardView } from "@squurl/canvas";
import { isMeta, take } from "../shell/keys.ts";

export function boardKey(
  e: KeyboardEvent,
  o: { view: BoardView | null; close(): void; undo(): void; redo(): void; tidy(): void },
): void {
  const { view } = o;
  const t = e.target as HTMLElement;
  // A menu or a popover over the board keeps its keys; those that change things are taken there.
  if (t.closest?.("[role='menu'], [role='dialog']")) {
    if (isMeta(e) && ["z", "a"].includes(e.key.toLowerCase())) e.preventDefault();
    return;
  }
  if (isMeta(e) && !e.altKey && e.key.toLowerCase() === "z") {
    e.preventDefault();
    if (e.shiftKey) o.redo();
    else o.undo();
    return;
  }
  // Control T, not Command T: the letter with Control alone, whatever has the keys.
  if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "t") {
    e.preventDefault();
    if (!e.repeat) o.tidy();
    return;
  }
  if (!view) return;
  if (e.key === "Escape" && !isMeta(e)) {
    e.preventDefault();
    // From a control: what is chosen is let go first, as from the board.
    if (view.engine.selection.size > 0) view.engine.select([]);
    else o.close();
    return;
  }
  // Nothing has the focus (a control that was pressed went away): the board does.
  if (t === document.body) {
    view.root.focus({ preventScroll: true });
    if (!view.root.dispatchEvent(new KeyboardEvent("keydown", e))) take(e);
    return;
  }
  // Select All would take the page's words, and Delete go back a page.
  if ((isMeta(e) && e.key === "a") || e.key === "Backspace" || e.key === "Delete")
    e.preventDefault();
}
