# Learnings: ui drag rail (lane DR1)

- 2026-12-01 (ui drag rail): a story can hold a pointer drag by dispatching synthetic `PointerEvent`s with `pointerId: 1` on the pressed card: both engines keep the mouse pointer active, so the grid's `setPointerCapture` does not throw. Send every move to the card, not to what is under the point: synthetic events are not retargeted to the capturing element.
- The grid selects on a plain press only at release whenever `onItemDragStart` is given (a card beside the selection is dragged alone, decision R11-5); the grid demo's e2e expects that. Without `onItemDragStart` (the Trash) a press still selects at once.
- What a drag carries is `ItemDragStart.selection` (`dragSelection`), never the grid's selection; drop targets mark themselves with `data-drop`, a list that scrolls during a drag with `data-drop-scroll` (grid/drop.ts).
- A raw U+202E reached a test file through the Write tool's `‮`; write such strings with `chr(92)` from Python and check `any(ord(c) > 127 ...)` after.
- The workbench's sample library (seed 3) already puts some saves in collections (the third card is in Interiors): a test that counts `added` sets membership first. After a rail click the old view's cards are still found: wait for `aria-current` and no `.sq-shell[data-settling]` before reading a card's box.
