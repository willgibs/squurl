/**
 * A consent prompt (the pairing panel) or Settings (`data-sq-modal`) is on screen. While it is,
 * no shortcut, paste or drop may act on the library behind it, wherever focus happens to be:
 * keys inside the panel belong to it, and keys anywhere else are not the person answering the
 * library. Focus can still sit on a card for a moment after Settings appears (it moves once the
 * dialog mounts), so the grid's own listener asks this too.
 */
export function modalPanelOpen(): boolean {
  return document.querySelector("[role='alertdialog'], [data-sq-modal]") !== null;
}
