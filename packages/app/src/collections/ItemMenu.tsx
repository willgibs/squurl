// Putting saves in collections from the grid: the context menu on a card (right-click,
// Shift+F10 or the menu key), the New collection dialog, and dragging saves onto a collection
// in the rail. All of them act on the grid's selection, so they go through the shell's actions.
import type { Collection, CollectionID, Item, ItemID } from "@squurl/api/types";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Glass,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  modalOpen,
} from "@squurl/ui";
import {
  type FormEvent,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { GridHandle, ItemDragSession, ItemDragStart } from "../grid/index.ts";
import { foundOnPage, linkAddress, openAddress } from "../shell/address.ts";
import { copyText } from "../shell/clipboard.ts";
import { plural } from "../shell/messages.ts";
import { displayName, typedName } from "./names.ts";

/** What the menu and a drop ask the shell to do with the selection. */
export type CollectionAction =
  | { kind: "collection"; id: CollectionID; name: string }
  | { kind: "uncollect"; id: CollectionID; name: string }
  | { kind: "cover"; id: CollectionID; name: string };

type Grid = RefObject<GridHandle<ItemID, Item> | null>;

const CARD = ".sq-shell-grid [role='option'][data-idx]";

/**
 * Makes sure the card the menu opens on is in the selection (it alone, if it was not), and
 * returns that card's item.
 */
function selectFor(grid: Grid, card: HTMLElement): Item | undefined {
  const ctl = grid.current?.controller;
  const idx = Number(card.dataset.idx);
  if (!ctl || !(idx >= 0) || idx >= ctl.rows.count) return undefined;
  if (!ctl.selection.has(ctl.rows.idAt(idx))) ctl.click(idx, { toggle: false, shift: false });
  return ctl.record(idx);
}

export interface ItemMenuProps {
  grid: Grid;
  collections: readonly Collection[];
  /** The collection the grid is showing, if it is showing one. */
  inCollection: Collection | null;
  /** How many items are selected (the menu reads it once open). */
  selected: number;
  onAction(action: CollectionAction): void;
  onNewCollection(): void;
}

export function ItemMenu(p: ItemMenuProps): ReactElement {
  const [anchor, setAnchor] = useState<Element | { getBoundingClientRect(): DOMRect } | null>(null);
  // The item the menu opened on: a link or post among one selected item gets the link's actions.
  const [target, setTarget] = useState<Item | undefined>(undefined);
  const { grid } = p;

  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      if (!card) return;
      e.preventDefault();
      setTarget(selectFor(grid, card));
      const { clientX: x, clientY: y } = e;
      setAnchor({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      if (!card) return;
      e.preventDefault();
      setTarget(selectFor(grid, card));
      setAnchor(card);
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey);
    };
  }, [grid]);

  const others = p.collections.filter((c) => c.id !== p.inCollection?.id);
  const close = useCallback(() => setAnchor(null), []);
  const act = (a: CollectionAction) => {
    close();
    p.onAction(a);
  };
  const here = p.inCollection;
  const link = p.selected === 1 ? linkAddress(target) : undefined;
  const page = link ? foundOnPage(target) : undefined;
  return (
    <Menu
      open={anchor !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      {anchor ? (
        <MenuContent
          anchor={anchor}
          label={plural(p.selected, "selected item")}
          finalFocus={() => {
            grid.current?.focus();
            return false;
          }}
        >
          {link ? (
            <>
              <MenuItem onClick={() => openAddress(link)}>Open link</MenuItem>
              {page ? (
                <MenuItem onClick={() => openAddress(page)}>Open page it was found on</MenuItem>
              ) : null}
              <MenuItem onClick={() => void copyText(link)}>Copy link address</MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuGroup>
            <MenuGroupLabel>Add to collection</MenuGroupLabel>
            {others.map((c) => (
              <MenuItem
                key={c.id}
                onClick={() => act({ kind: "collection", id: c.id, name: displayName(c) })}
              >
                {displayName(c)}
              </MenuItem>
            ))}
            <MenuItem
              onClick={() => {
                close();
                p.onNewCollection();
              }}
            >
              New collection…
            </MenuItem>
          </MenuGroup>
          {here ? (
            <>
              <MenuSeparator />
              <MenuItem
                onClick={() => act({ kind: "uncollect", id: here.id, name: displayName(here) })}
              >
                Remove from {displayName(here)}
              </MenuItem>
              {p.selected === 1 ? (
                <MenuItem
                  onClick={() => act({ kind: "cover", id: here.id, name: displayName(here) })}
                >
                  Use as cover
                </MenuItem>
              ) : null}
            </>
          ) : null}
        </MenuContent>
      ) : null}
    </Menu>
  );
}

// ---------------------------------------------------------------- dialog

export interface NewCollectionDialogProps {
  /** How many items will go in; the dialog is open while this is above zero. */
  count: number;
  onCreate(name: string): void;
  onClose(): void;
}

/** Names a new collection for the selected items (the overlay dialog, recipes §14). */
export function NewCollectionDialog({
  count,
  onCreate,
  onClose,
}: NewCollectionDialogProps): ReactElement {
  const [name, setName] = useState("");
  const open = count > 0;
  useEffect(() => {
    if (open) setName("");
  }, [open]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const clean = typedName(name);
    if (!clean) return;
    onCreate(clean);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        title="New collection"
        description={`${plural(count, "selected item")} will go in it.`}
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button
              variant="ink"
              type="submit"
              form="sq-new-collection"
              disabled={!typedName(name)}
            >
              Create
            </Button>
          </>
        }
      >
        <form id="sq-new-collection" onSubmit={submit}>
          <input
            className="sq-shell-input"
            aria-label="Collection name"
            placeholder="Collection name"
            value={name}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ drag

const TARGET = "a[href^='#collection:']";

/**
 * Dragging saves from the grid onto a collection in the rail. Returns the grid's
 * `onItemDragStart` and the label that follows the pointer while a drag is on.
 */
export function useItemDrag(
  selectedCount: () => number,
  collections: readonly Collection[],
  onDrop: (action: CollectionAction) => void,
): {
  onItemDragStart(info: ItemDragStart<ItemID>, e: PointerEvent): ItemDragSession | undefined;
  label: ReactElement | null;
} {
  const [at, setAt] = useState<{ x: number; y: number; count: number } | null>(null);
  const list = useRef(collections);
  list.current = collections;
  const drop = useRef(onDrop);
  drop.current = onDrop;

  const onItemDragStart = useCallback(
    (_info: ItemDragStart<ItemID>, e: PointerEvent): ItemDragSession => {
      const count = Math.max(1, selectedCount());
      let over: HTMLElement | null = null;
      const mark = (el: HTMLElement | null) => {
        if (el === over) return;
        over?.removeAttribute("data-drop-target");
        el?.setAttribute("data-drop-target", "");
        over = el;
      };
      const find = (x: number, y: number) =>
        document.elementFromPoint(x, y)?.closest<HTMLElement>(TARGET) ?? null;
      setAt({ x: e.clientX, y: e.clientY, count });
      return {
        move(ev) {
          setAt({ x: ev.clientX, y: ev.clientY, count });
          mark(find(ev.clientX, ev.clientY));
        },
        end(ev, cancelled) {
          const el = cancelled ? null : find(ev.clientX, ev.clientY);
          mark(null);
          setAt(null);
          const id = el?.getAttribute("href")?.slice("#collection:".length) as
            | CollectionID
            | undefined;
          const c = id ? list.current.find((x) => x.id === id) : undefined;
          // A consent panel that appeared mid-drag owns the window: the drop does nothing.
          if (c && !modalOpen()) {
            drop.current({ kind: "collection", id: c.id, name: displayName(c) });
          }
        },
      };
    },
    [selectedCount],
  );

  const label = at ? (
    <Glass
      className="sq-collections-drag"
      shape="capsule"
      aria-hidden="true"
      style={{ left: at.x + 14, top: at.y + 14 }}
    >
      {plural(at.count, "item")}
    </Glass>
  ) : null;
  return { onItemDragStart, label };
}
