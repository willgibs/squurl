// The context menu on a card (cardMenu.ts says where it opens). It acts on the grid's selection, so
// it goes through the shell's actions.
import type { Collection, CollectionID, Item, ItemID } from "@squurl/api/types";
import {
  Icon,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuSubmenu,
} from "@squurl/ui";
import { Check } from "lucide-react";
import { Fragment, type ReactElement, useEffect, useEffectEvent, useState } from "react";
import { type AddToBoardChoices, AddToBoardRows } from "../boards/AddToBoard.tsx";
import type { OpensIn } from "../host.ts";
import { canBeInSight } from "../inSight.ts";
import { linkAddress, openAddress } from "../shell/address.ts";
import { copyText } from "../shell/clipboard.ts";
import { foundOnPage } from "../shell/foundOnPage.ts";
import { plural } from "../shell/messages.ts";
import type { CardMenu, Grid } from "./cardMenu.ts";
import { hasFile } from "./hasFile.ts";
import { menuRows, type RowId } from "./itemMenuRows.ts";
import { displayName } from "./names.ts";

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
  | { kind: "removePicture" }
  | { kind: "trash" };

/** What the menu's rows do that is not a collection action; the Shell gives them. */
export interface ItemMenuActions {
  /** The focused view on this item, or the stack it lies on. */
  open(id: ItemID): void;
  /** The stack the item lies on is single cards from now on. */
  takeApart?(id: ItemID): void;
  /** The Inspector's title field, its text selected, for this item. */
  rename(id: ItemID): void;
  /** The selection's ids (at most 500) and their records, read where the grid has none. */
  selectedIds(): ItemID[];
  records(ids: readonly ItemID[]): Promise<ReadonlyMap<ItemID, Item>>;
  /** Each absent where the host has no command for it (a browser). */
  quickLook?(): void;
  inSight?(ids: readonly ItemID[]): void;
  copy?(ids: readonly ItemID[]): void;
  share?(
    what: { items?: readonly ItemID[]; urls?: readonly string[]; text?: string },
    at: { x: number; y: number },
  ): void;
  reveal?(ids: readonly ItemID[]): void;
  openFile?(id: ItemID): void;
  defaultApp?(id: ItemID): Promise<OpensIn>;
  /** Asks who made what is selected. */
  setMaker?(): void;
  /** The pictures nearest to this one, as a search (More like this). */
  moreLike?(id: ItemID): void;
  /** Get Picture: which of these are links it can be asked for, and asking for it. */
  pictures?: {
    of(items: Iterable<Item>): Item[];
    get(links: readonly Item[]): void;
  };
  /** The save's file is missing (lane MF1): the rows that need it are dimmed or leave it out. */
  isMissing?(id: ItemID): boolean;
}

export interface ItemMenuProps {
  grid: Grid;
  menu: CardMenu;
  collections: readonly Collection[];
  /** The collection the grid is showing, if it is showing one. */
  inCollection: Collection | null;
  /** The Hidden view: Unhide instead of Hide. */
  hidden?: boolean;
  /** How many items are selected (the menu reads it once open). */
  selected: number;
  onAction(action: ItemAction): void;
  onNewCollection(): void;
  /** Add to Board: a new one, or one of those there are. */
  toBoard: AddToBoardChoices;
  actions?: ItemMenuActions;
}

/** What each item's file opens in, as last heard: shown at once, and asked again at each opening. By
 * the item, since two files said to be of one kind need not be. */
const opensIn = new Map<ItemID, OpensIn>();

/** Several selected: how many have a file, and how many have a file or an address. */
interface Counts {
  /** The files that are there; `missing` counts the others. */
  files: ItemID[];
  links: string[];
  /** Those of the files that can be kept in sight. */
  sights: ItemID[];
  missing: number;
  items: Item[];
}

function countsOf(
  records: ReadonlyMap<ItemID, Item>,
  ids: readonly ItemID[],
  isMissing: (id: ItemID) => boolean = () => false,
): Counts {
  const files: ItemID[] = [];
  const links: string[] = [];
  const sights: ItemID[] = [];
  let missing = 0;
  for (const id of ids) {
    const r = records.get(id);
    if (hasFile(r) && isMissing(id)) missing++;
    else if (hasFile(r)) {
      files.push(id);
      if (r && canBeInSight(r)) sights.push(id);
    } else {
      const link = linkAddress(r);
      if (link) links.push(link);
    }
  }
  return { files, links, sights, missing, items: [...records.values()] };
}

/** The highlighted row's right edge, where the share picker shows. */
function rowPoint(): { x: number; y: number } {
  const row = document.querySelector(".sq-menu-item[data-highlighted]");
  const r = row?.getBoundingClientRect();
  return r ? { x: r.right, y: r.top + r.height / 2 } : { x: 0, y: 0 };
}

export function ItemMenu(p: ItemMenuProps): ReactElement {
  // The item the menu opened on: a link or post among one selected item gets the link's actions.
  const { anchor, item: target, opening, close } = p.menu;
  const [counts, setCounts] = useState<Counts | null>(null);
  const [appName, setAppName] = useState<OpensIn>(null);
  const { grid, actions } = p;

  // Each opening reads what the rows need: the selection's records, the default app's name.
  const [rowsOf, setRowsOf] = useState(0);
  if (rowsOf !== opening) {
    setRowsOf(opening);
    setCounts(null);
    setAppName((target && opensIn.get(target.id)) ?? null);
  }
  const read = useEffectEvent((current: () => boolean) => {
    if (!actions) return;
    const ids = actions.selectedIds();
    if (ids.length > 1) {
      void actions.records(ids).then((records) => {
        if (current()) setCounts(countsOf(records, ids, actions.isMissing));
      });
    } else if (target && hasFile(target) && actions.defaultApp && actions.openFile) {
      void actions
        .defaultApp(target.id)
        .then((name) => {
          opensIn.set(target.id, name);
          if (current()) setAppName(name);
        })
        .catch(() => {});
    }
  });
  useEffect(() => {
    if (opening === 0) return;
    // An answer for an earlier opening does not reach this one's rows.
    let current = true;
    read(() => current);
    return () => {
      current = false;
    };
  }, [opening]);

  const act = (a: ItemAction) => {
    close();
    p.onAction(a);
  };
  const here = p.inCollection;
  const one = p.selected === 1 ? target : undefined;
  const link = linkAddress(one);
  const cards = grid.current?.controller.rows;
  const stack = (cards && target && cards.idsAt(cards.indexOf(target.id)).length) || 1;
  const pictureless = actions?.pictures?.of(one ? [one] : (counts?.items ?? [])) ?? [];
  const { label, groups } = menuRows({
    count: p.selected,
    item: one,
    stack: stack > 1 && stack === p.selected,
    here,
    hidden: p.hidden ?? false,
    host: {
      quickLook: !!actions?.quickLook,
      inSight: !!actions?.inSight,
      copy: !!actions?.copy,
      share: !!actions?.share,
      reveal: !!actions?.reveal,
      openFile: !!actions?.openFile,
      similar: !!actions?.moreLike,
      visits: !!actions?.pictures,
    },
    files: counts ? counts.files.length : null,
    shareable: counts ? counts.files.length + counts.links.length : null,
    sights: counts ? counts.sights.length : null,
    appName,
    fileMissing: !!one && !!actions?.isMissing?.(one.id),
    missing: counts ? counts.missing : null,
    pictureless: pictureless.length,
  });
  const run = (id: RowId) => {
    const item = one;
    const at = id === "share" ? rowPoint() : { x: 0, y: 0 };
    close();
    switch (id) {
      case "open":
        if (item) actions?.open(item.id);
        else {
          const first = actions?.selectedIds()[0];
          if (first) actions?.open(first);
        }
        return;
      case "takeApart":
        if (target) actions?.takeApart?.(target.id);
        return;
      case "rename":
        if (item) actions?.rename(item.id);
        return;
      case "openLink":
        if (link) openAddress(link);
        return;
      case "getPicture":
        actions?.pictures?.get(pictureless);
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
      case "inSight":
        actions?.inSight?.(item ? [item.id] : (counts?.sights ?? []));
        return;
      case "maker":
        actions?.setMaker?.();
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
      case "removePicture":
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
      case "board":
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
    <MenuSubmenu key="add" label="Add to Collection">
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
        takesFocus
        onClick={() => {
          close();
          p.onNewCollection();
        }}
      >
        New Collection…
      </MenuItem>
    </MenuSubmenu>
  );
  const rowsShown = groups.map((rows, i) => (
    <Fragment key={rows[0]?.id}>
      {i > 0 ? <MenuSeparator /> : null}
      {rows.map((row) =>
        row.id === "add" ? (
          addMenu
        ) : row.id === "board" ? (
          <MenuSubmenu key="board" label="Add to Board">
            <AddToBoardRows
              {...p.toBoard}
              onNew={() => {
                close();
                p.toBoard.onNew();
              }}
              onAdd={(b) => {
                close();
                p.toBoard.onAdd(b);
              }}
            />
          </MenuSubmenu>
        ) : (
          <MenuItem
            key={row.id}
            {...(row.shortcut ? { shortcut: row.shortcut } : {})}
            {...(row.disabled ? { disabled: true, title: row.why } : {})}
            takesFocus={["open", "takeApart", "rename", "maker"].includes(row.id)}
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
          className="sq-item-menu"
          label={plural(p.selected, "selected item")}
          finalFocus={(_, movedOn) => {
            if (!movedOn) grid.current?.focus();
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
