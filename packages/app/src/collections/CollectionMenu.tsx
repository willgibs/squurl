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
import type { ReactElement } from "react";
import { PLAY } from "../shell/views.ts";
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
  keys = false,
  canMove,
  index,
  count,
  finalFocus,
  onOpen,
  onPlay,
  saves,
  onSaves,
  onRename,
  onColor,
  onResetCover,
  onNewBoard,
  onSaveFile,
  onMove,
  all,
  onNest,
  onHide,
  isHidden = false,
  onDelete,
}: {
  state: { collection: Collection; anchor: MenuAnchor };
  /** F2, Delete and ⌥↑ work where the menu was opened, so it names them. */
  keys?: boolean;
  canMove: boolean;
  index: number;
  count: number;
  finalFocus(how: unknown, movedOn: boolean): HTMLElement | null;
  /** Absent on its own page. */
  onOpen: (() => void) | undefined;
  /** Absent for an empty one and a hidden one. */
  onPlay?: (() => void) | undefined;
  /** New items go to it. */
  saves: boolean;
  /** Turns that on, or off again. */
  onSaves(): void;
  /** Absent where there is no row to write the name in. */
  onRename: (() => void) | undefined;
  onColor(): void;
  onResetCover(): void;
  /** A board of everything in it; absent for an empty one. */
  onNewBoard: (() => void) | undefined;
  /** It as one file; absent for an empty one, and where no file can be written. */
  onSaveFile: (() => void) | undefined;
  onMove(delta: number): void;
  /** Every collection, for Move into. */
  all: readonly Collection[];
  /** Absent for a hidden one, which comes back to where it was. */
  onNest: ((parent: Collection | null) => void) | undefined;
  /** Hides it, or brings it back; absent for one that is hidden with the one around it. */
  onHide: (() => void) | undefined;
  /** It is out of sight. */
  isHidden?: boolean;
  onDelete(): void;
}): ReactElement {
  // The collection as the list has it now (a move into another may have changed it).
  const c = all.find((x) => x.id === state.collection.id) ?? state.collection;
  // Move into: the collections at the top level (one level of nesting: a collection inside
  // another cannot take one), without this one, its own parent checked. Dimmed for a parent.
  const holdsOthers = all.some((x) => x.parentId === c.id);
  const into = all.filter((x) => x.id !== c.id && !x.parentId);
  const key = (shortcut: string) => (keys ? { shortcut } : {});
  return (
    <MenuContent
      anchor={state.anchor}
      align="start"
      label={`Actions for ${displayName(c)}`}
      finalFocus={finalFocus}
    >
      {onOpen ? <MenuItem onClick={onOpen}>Open</MenuItem> : null}
      {onPlay ? <MenuItem onClick={onPlay}>{PLAY}</MenuItem> : null}
      <MenuItem end={tick(saves)} checked={saves} checkbox onClick={onSaves}>
        Save New Items Here
      </MenuItem>
      {onOpen || onRename ? <MenuSeparator /> : null}
      {onRename ? (
        <MenuItem {...key("F2")} takesFocus onClick={onRename}>
          Rename
        </MenuItem>
      ) : null}
      <MenuItem takesFocus onClick={onColor}>
        Color…
      </MenuItem>
      {c.coverItemId ? <MenuItem onClick={onResetCover}>Remove Cover</MenuItem> : null}
      {onNewBoard ? (
        <MenuItem takesFocus onClick={onNewBoard}>
          New Board from Collection
        </MenuItem>
      ) : null}
      {onSaveFile ? (
        <MenuItem takesFocus onClick={onSaveFile}>
          Save as File…
        </MenuItem>
      ) : null}
      {canMove ? (
        <>
          <MenuSeparator />
          <MenuItem {...key("⌥↑")} disabled={index <= 0} onClick={() => onMove(-1)}>
            Move Up
          </MenuItem>
          <MenuItem {...key("⌥↓")} disabled={index >= count - 1} onClick={() => onMove(1)}>
            Move Down
          </MenuItem>
        </>
      ) : onNest ? (
        <MenuSeparator />
      ) : null}
      {onNest ? (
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
      ) : null}
      <MenuSeparator />
      {onHide ? <MenuItem onClick={onHide}>{isHidden ? "Unhide" : "Hide"}</MenuItem> : null}
      <MenuItem {...key("⌫")} onClick={onDelete}>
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
