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
  Icon,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
  modalOpen,
} from "@squurl/ui";
import { Check } from "lucide-react";
import {
  type FormEvent,
  Fragment,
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
import { hasFile, menuRows, type RowId } from "./itemMenuRows.ts";
import { displayName, typedName } from "./names.ts";

/** What the menu and a drop ask the shell to do with the selection. */
export type CollectionAction =
  | { kind: "collection"; id: CollectionID; name: string }
  | { kind: "uncollect"; id: CollectionID; name: string }
  | { kind: "cover"; id: CollectionID; name: string };

/** What the card's menu asks the shell to do with the selection: the built actions. */
export type ItemAction =
  | CollectionAction
  | { kind: "hide" }
  | { kind: "unhide" }
  | { kind: "trash" };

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

/** What the menu's rows do that is not a collection action; the Shell gives them. */
export interface ItemMenuActions {
  /** The focused view on this item. */
  open(id: ItemID): void;
  /** The Inspector's title field, its text selected, for this item. */
  rename(id: ItemID): void;
  /** The selection's ids (at most 500) and their records, read where the grid has none. */
  selectedIds(): ItemID[];
  records(ids: readonly ItemID[]): Promise<ReadonlyMap<ItemID, Item>>;
  /** Each absent where the host has no command for it (a browser). */
  quickLook?(): void;
  copy?(ids: readonly ItemID[]): void;
  share?(
    what: { items?: readonly ItemID[]; urls?: readonly string[]; text?: string },
    at: { x: number; y: number },
  ): void;
  reveal?(ids: readonly ItemID[]): void;
  openFile?(id: ItemID): void;
  defaultApp?(id: ItemID): Promise<string | null>;
  /** The pictures nearest to this one, as a search (More like this). */
  moreLike?(id: ItemID): void;
  /** The save's file is missing (lane MF1): the rows that need it are dimmed or leave it out. */
  isMissing?(id: ItemID): boolean;
}

export interface ItemMenuProps {
  grid: Grid;
  collections: readonly Collection[];
  /** The collection the grid is showing, if it is showing one. */
  inCollection: Collection | null;
  /** The Hidden view: Unhide instead of Hide. */
  hidden?: boolean;
  /** How many items are selected (the menu reads it once open). */
  selected: number;
  onAction(action: ItemAction): void;
  onNewCollection(): void;
  actions?: ItemMenuActions;
}

/** The default app's name per file kind, kept for the session (R17-3 d7). */
const appNames = new Map<string, string | null>();

/** Several selected: how many have a file, and how many have a file or an address. */
interface Counts {
  /** The files that are there; `missing` counts the others. */
  files: ItemID[];
  links: string[];
  missing: number;
}

function countsOf(
  records: ReadonlyMap<ItemID, Item>,
  ids: readonly ItemID[],
  isMissing: (id: ItemID) => boolean = () => false,
): Counts {
  const files: ItemID[] = [];
  const links: string[] = [];
  let missing = 0;
  for (const id of ids) {
    const r = records.get(id);
    if (hasFile(r) && isMissing(id)) missing++;
    else if (hasFile(r)) files.push(id);
    else {
      const link = linkAddress(r);
      if (link) links.push(link);
    }
  }
  return { files, links, missing };
}

/** The highlighted row's right edge, where the share picker shows. */
function rowPoint(): { x: number; y: number } {
  const row = document.querySelector(".sq-menu-item[data-highlighted]");
  const r = row?.getBoundingClientRect();
  return r ? { x: r.right, y: r.top + r.height / 2 } : { x: 0, y: 0 };
}

export function ItemMenu(p: ItemMenuProps): ReactElement {
  const [anchor, setAnchor] = useState<Element | { getBoundingClientRect(): DOMRect } | null>(null);
  // The item the menu opened on: a link or post among one selected item gets the link's actions.
  const [target, setTarget] = useState<Item | undefined>(undefined);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [appName, setAppName] = useState<string | null>(null);
  // A row that moves focus elsewhere (Open, Rename…) keeps the menu from giving it to the grid.
  const keepFocus = useRef(false);
  // Each opening's number: an answer for an earlier opening does not reach this one's rows.
  const openings = useRef(0);
  const { grid, actions } = p;

  // Each opening reads what the rows need: the selection's records, the default app's name.
  const opened = useCallback(
    (item: Item | undefined) => {
      const opening = ++openings.current;
      const current = () => opening === openings.current;
      setTarget(item);
      setCounts(null);
      const mime = item?.mime;
      setAppName(mime ? (appNames.get(mime) ?? null) : null);
      if (!actions) return;
      const ids = actions.selectedIds();
      if (ids.length > 1) {
        void actions.records(ids).then((records) => {
          if (current()) setCounts(countsOf(records, ids, actions.isMissing));
        });
      } else if (item && hasFile(item) && actions.defaultApp && actions.openFile) {
        const key = item.mime ?? "";
        if (mime && appNames.has(mime)) return;
        void actions
          .defaultApp(item.id)
          .then((name) => {
            if (key) appNames.set(key, name);
            if (current()) setAppName(name);
          })
          .catch(() => {});
      }
    },
    [actions],
  );

  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      if (!card) return;
      e.preventDefault();
      opened(selectFor(grid, card));
      const { clientX: x, clientY: y } = e;
      setAnchor({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      const card = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(CARD);
      if (!card) return;
      e.preventDefault();
      opened(selectFor(grid, card));
      setAnchor(card);
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey);
    };
  }, [grid, opened]);

  const close = useCallback(() => setAnchor(null), []);
  const act = (a: ItemAction) => {
    close();
    p.onAction(a);
  };
  const here = p.inCollection;
  const one = p.selected === 1 ? target : undefined;
  const link = linkAddress(one);
  const { label, groups } = menuRows({
    count: p.selected,
    item: one,
    here,
    hidden: p.hidden ?? false,
    host: {
      quickLook: !!actions?.quickLook,
      copy: !!actions?.copy,
      share: !!actions?.share,
      reveal: !!actions?.reveal,
      openFile: !!actions?.openFile,
      similar: !!actions?.moreLike,
    },
    files: counts ? counts.files.length : null,
    shareable: counts ? counts.files.length + counts.links.length : null,
    appName,
    fileMissing: !!one && !!actions?.isMissing?.(one.id),
    missing: counts ? counts.missing : null,
  });
  const run = (id: RowId) => {
    const item = one;
    const at = id === "share" ? rowPoint() : { x: 0, y: 0 };
    if (id === "open" || id === "rename") keepFocus.current = true;
    close();
    switch (id) {
      case "open":
        if (item) actions?.open(item.id);
        else {
          const first = actions?.selectedIds()[0];
          if (first) actions?.open(first);
        }
        return;
      case "rename":
        if (item) actions?.rename(item.id);
        return;
      case "openLink":
        if (link) openAddress(link);
        return;
      case "openPage": {
        const page = foundOnPage(item);
        if (page) openAddress(page);
        return;
      }
      case "quickLook":
        actions?.quickLook?.();
        return;
      case "moreLike":
        if (item) actions?.moreLike?.(item.id);
        return;
      case "copy":
        actions?.copy?.(item ? [item.id] : (counts?.files ?? []));
        return;
      case "copyLink":
        if (link) void copyText(link);
        return;
      case "share":
        if (item) {
          actions?.share?.(
            hasFile(item)
              ? { items: [item.id] }
              : link
                ? { urls: [link] }
                : { text: item.note ?? "" },
            at,
          );
        } else if (counts) {
          actions?.share?.(
            {
              ...(counts.files.length ? { items: counts.files } : {}),
              ...(counts.links.length ? { urls: counts.links } : {}),
            },
            at,
          );
        }
        return;
      case "reveal":
        actions?.reveal?.(item ? [item.id] : (counts?.files ?? []));
        return;
      case "openIn":
        if (item) actions?.openFile?.(item.id);
        return;
      case "hide":
      case "unhide":
      case "trash":
        p.onAction({ kind: id });
        return;
      case "uncollect":
        if (here) p.onAction({ kind: "uncollect", id: here.id, name: displayName(here) });
        return;
      case "cover":
        if (here) p.onAction({ kind: "cover", id: here.id, name: displayName(here) });
        return;
      case "add":
        return;
    }
  };
  // One item: a check on each collection it is in; choosing a checked one takes it out.
  const inIds = p.selected === 1 && one ? new Set(one.collectionIds) : null;
  const tick = (on: boolean) => (
    <span className="sq-menu-check" aria-hidden="true">
      {on ? <Icon icon={Check} size={14} /> : null}
    </span>
  );
  const addMenu = (
    <MenuSubmenu key="add" label="Add to collection">
      {p.collections.map((c) => {
        const on = inIds?.has(c.id) ?? false;
        const name = displayName(c);
        return (
          <MenuItem
            key={c.id}
            icon={tick(on)}
            label={name}
            {...(inIds ? { checked: on, checkbox: true } : {})}
            onClick={() => act({ kind: on ? "uncollect" : "collection", id: c.id, name })}
          >
            {name}
          </MenuItem>
        );
      })}
      {p.collections.length > 0 ? <MenuSeparator /> : null}
      <MenuItem
        icon={tick(false)}
        onClick={() => {
          // The dialog takes focus; the menu must not give it to the grid after.
          keepFocus.current = true;
          close();
          p.onNewCollection();
        }}
      >
        New collection…
      </MenuItem>
    </MenuSubmenu>
  );
  const rowsShown = groups.map((rows, i) => (
    <Fragment key={rows[0]?.id}>
      {i > 0 ? <MenuSeparator /> : null}
      {rows.map((row) =>
        row.id === "add" ? (
          addMenu
        ) : (
          <MenuItem
            key={row.id}
            {...(row.shortcut ? { shortcut: row.shortcut } : {})}
            {...(row.disabled ? { disabled: true, title: row.why } : {})}
            onClick={() => run(row.id)}
          >
            {row.text}
          </MenuItem>
        ),
      )}
    </Fragment>
  ));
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
            if (keepFocus.current) keepFocus.current = false;
            else grid.current?.focus();
            return false;
          }}
        >
          {label ? (
            <MenuGroup>
              <MenuGroupLabel>{label}</MenuGroupLabel>
              {rowsShown}
            </MenuGroup>
          ) : (
            rowsShown
          )}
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
        end(ev, canceled) {
          const el = canceled ? null : find(ev.clientX, ev.clientY);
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
