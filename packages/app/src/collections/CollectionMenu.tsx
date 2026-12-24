// A shelf's menu (its actions button, a right-click, or Shift+F10) and the color choice it opens.
import type { Collection, HexColor } from "@squurl/api/types";
import {
  Button,
  Icon,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
  PopoverContent,
  SwatchButton,
} from "@squurl/ui";
import { Check } from "lucide-react";
import { type ReactElement, useRef } from "react";
import { displayName } from "./names.ts";
import { COLLECTION_COLORS } from "./palette.ts";
import type { MenuAnchor } from "./Shelf.tsx";

const tick = (on: boolean): ReactElement => (
  <span className="sq-menu-check" aria-hidden="true">
    {on ? <Icon icon={Check} size={14} /> : null}
  </span>
);

export function CollectionMenu({
  state,
  canMove,
  index,
  count,
  finalFocus,
  onOpen,
  onRename,
  onColor,
  onResetCover,
  onNewBoard,
  onMove,
  all,
  onNest,
  onDelete,
}: {
  state: { collection: Collection; anchor: MenuAnchor };
  canMove: boolean;
  index: number;
  count: number;
  finalFocus(): HTMLElement | null;
  onOpen(): void;
  onRename(): void;
  onColor(): void;
  onResetCover(): void;
  /** A board of everything in it; absent for an empty one. */
  onNewBoard: (() => void) | undefined;
  onMove(delta: number): void;
  /** Every collection, for Move into. */
  all: readonly Collection[];
  onNest(parent: Collection | null): void;
  onDelete(): void;
}): ReactElement {
  // The collection as the list has it now (a move into another may have changed it).
  const c = all.find((x) => x.id === state.collection.id) ?? state.collection;
  // Move into: the collections at the top level (one level of nesting: a collection inside
  // another cannot take one), without this one, its own parent checked. Dimmed for a parent.
  const holdsOthers = all.some((x) => x.parentId === c.id);
  const into = all.filter((x) => x.id !== c.id && !x.parentId);
  // Rename, Colour and a new board move focus on themselves; everything else gives it back to the shelf.
  const keep = useRef(false);
  return (
    <MenuContent
      anchor={state.anchor}
      align="start"
      label={`Actions for ${displayName(c)}`}
      finalFocus={() => (keep.current ? false : finalFocus())}
    >
      <MenuItem onClick={onOpen}>Open</MenuItem>
      <MenuItem
        shortcut="F2"
        onClick={() => {
          keep.current = true;
          onRename();
        }}
      >
        Rename
      </MenuItem>
      <MenuItem
        onClick={() => {
          keep.current = true;
          onColor();
        }}
      >
        Color…
      </MenuItem>
      {c.coverItemId ? <MenuItem onClick={onResetCover}>Remove Cover</MenuItem> : null}
      {onNewBoard ? (
        <MenuItem
          onClick={() => {
            keep.current = true;
            onNewBoard();
          }}
        >
          New Board from Collection
        </MenuItem>
      ) : null}
      {canMove ? (
        <>
          <MenuSeparator />
          <MenuItem shortcut="⌥↑" disabled={index <= 0} onClick={() => onMove(-1)}>
            Move Up
          </MenuItem>
          <MenuItem shortcut="⌥↓" disabled={index >= count - 1} onClick={() => onMove(1)}>
            Move Down
          </MenuItem>
        </>
      ) : (
        <MenuSeparator />
      )}
      <MenuSubmenu label="Move Into" disabled={holdsOthers}>
        <MenuItem
          icon={tick(!c.parentId)}
          checked={!c.parentId}
          checkbox
          disabled={!c.parentId}
          onClick={() => onNest(null)}
        >
          Top Level
        </MenuItem>
        {into.length > 0 ? <MenuSeparator /> : null}
        {into.map((x) => (
          <MenuItem
            key={x.id}
            icon={tick(x.id === c.parentId)}
            checked={x.id === c.parentId}
            checkbox
            label={displayName(x)}
            onClick={() => {
              if (x.id !== c.parentId) onNest(x);
            }}
          >
            {displayName(x)}
          </MenuItem>
        ))}
      </MenuSubmenu>
      <MenuSeparator />
      <MenuItem shortcut="⌫" onClick={onDelete}>
        Delete Collection
      </MenuItem>
    </MenuContent>
  );
}

export function ColorPicker({
  c,
  anchor,
  finalFocus,
  onPick,
}: {
  c: Collection;
  anchor: Element | null;
  finalFocus(): HTMLElement | null;
  onPick(hex: HexColor | null): void;
}): ReactElement {
  return (
    <PopoverContent
      title={`Color of ${displayName(c)}`}
      anchor={anchor}
      align="start"
      className="sq-collections-colors"
      finalFocus={finalFocus}
    >
      <div className="sq-collections-swatches">
        {COLLECTION_COLORS.map((k) => (
          <SwatchButton
            key={k.hex}
            color={k.hex}
            name={k.name}
            pressed={c.color === k.hex}
            onPressedChange={() => onPick(k.hex)}
          />
        ))}
      </div>
      <Button variant="neutral" size="sm" disabled={!c.color} onClick={() => onPick(null)}>
        No Color
      </Button>
    </PopoverContent>
  );
}
