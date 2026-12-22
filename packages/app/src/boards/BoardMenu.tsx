// The menu of a secondary click on an open board, or Shift F10: for what is chosen, or for the
// board itself.
import type { BoardView, OrderStep } from "@squurl/canvas";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuSubmenu } from "@squurl/ui";
import { type ReactElement, useRef, useSyncExternalStore } from "react";
import type { BoardAct } from "./BoardControls.tsx";
import { chosenOn } from "./chosen.ts";

export interface MenuPoint {
  x: number;
  y: number;
}

export const ORDER_ROWS: readonly (readonly [OrderStep, string, string])[] = [
  ["front", "Bring to Front", "⇧⌘]"],
  ["forward", "Bring Forward", "⌘]"],
  ["backward", "Send Backward", "⌘["],
  ["back", "Send to Back", "⇧⌘["],
];

export function BoardMenu(p: {
  view: BoardView;
  at: MenuPoint | null;
  onClose(): void;
  act: BoardAct;
}): ReactElement {
  const { view, at, act } = p;
  const { engine } = view;
  const selection = useSyncExternalStore(
    (fn) => engine.subscribe(fn),
    () => engine.selection,
  );
  const c = chosenOn(engine.doc, selection);
  // Opening an item takes the focus along; everything else gives it back to the board.
  const opened = useRef(false);
  return (
    <Menu open={at !== null} onOpenChange={(open) => !open && p.onClose()}>
      {at ? (
        <MenuContent
          anchor={{ getBoundingClientRect: () => new DOMRect(at.x, at.y, 0, 0) }}
          label={c.count > 0 ? "Selection" : "Board"}
          finalFocus={() => {
            const away = opened.current;
            opened.current = false;
            return away ? false : view.root;
          }}
        >
          {c.count === 0 ? (
            <>
              <MenuItem
                shortcut="⌘A"
                disabled={engine.doc.nodes.size === 0}
                onClick={() => act("all")}
              >
                Select All
              </MenuItem>
              <MenuItem shortcut="⇧1" onClick={() => act("fit")}>
                Fit Board
              </MenuItem>
            </>
          ) : (
            <>
              {c.opens ? (
                <MenuItem
                  shortcut="↵"
                  onClick={() => {
                    opened.current = true;
                    act("open");
                  }}
                >
                  Open
                </MenuItem>
              ) : null}
              {c.crops ? (
                <MenuItem shortcut="⇧↵" onClick={() => act("crop")}>
                  Crop
                </MenuItem>
              ) : null}
              {c.trashed > 0 ? (
                <MenuItem onClick={() => act("restore")}>Restore from Trash</MenuItem>
              ) : null}
              {c.opens || c.crops || c.trashed > 0 ? <MenuSeparator /> : null}
              <MenuItem shortcut="⌘D" onClick={() => act("duplicate")}>
                Duplicate
              </MenuItem>
              <MenuSubmenu label="Order">
                {ORDER_ROWS.map(([step, label, keys]) => (
                  <MenuItem key={step} shortcut={keys} onClick={() => act(step)}>
                    {label}
                  </MenuItem>
                ))}
              </MenuSubmenu>
              <MenuSeparator />
              <MenuItem shortcut="⌫" onClick={() => act("remove")}>
                Remove from Board
              </MenuItem>
            </>
          )}
        </MenuContent>
      ) : null}
    </Menu>
  );
}
