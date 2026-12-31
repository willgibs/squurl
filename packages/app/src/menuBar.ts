// The menu bar's page items: for each palette registry command a menu bar item runs, the title
// it shows (or its two titles, as the state turns). The host is told them with
// `HostServices.setMenuItems`, each enabled exactly when its command can run; a chosen item comes
// back as `onMenuCommand` and runs the registry's command. A new item is added here, and
// its row in the shell's menu, MainMenu.swift.
import { modalOpen } from "@squurl/ui";
import { useEffect, useRef } from "react";
import type { HostServices, MenuItemState, OpensIn } from "./host.ts";
import { paletteCommands } from "./palette/registry.ts";
import { cleanName } from "./shell/labels.ts";
import { RAIL_TOGGLE } from "./shell/views.ts";

interface MenuBarEntry {
  /** The title while the state is off, and while it is on (the same when it never turns). */
  titles: readonly [off: string, on: string];
}

const one = (title: string): MenuBarEntry => ({ titles: [title, title] });

/** Registry id to its menu bar titles (title case), menu by menu. */
export const MENU_BAR: Readonly<Record<string, MenuBarEntry>> = {
  // File
  "collection.new": one("New Collection"),
  "board.new": { titles: ["New Board", "New Board from Selection"] },
  "search.keep": { titles: ["Keep Search", "Keep Change to Search"] },
  "library.add": one("Add…"),
  "library.bringIn": one("Bring In a Folder…"),
  "collection.saveHere": one("Save New Items Here"),
  "collection.saveFile": one("Save Collection as File…"),
  "item.openFocused": one("Open"),
  "selection.reveal": one("Show in Finder"),
  "selection.openFile": one("Open in Default App"),
  "selection.hide": { titles: ["Hide", "Unhide"] },
  "selection.trash": one("Move to Trash"),
  "library.openAnother": one("Open Another Library…"),
  // Edit
  "history.undo": one("Undo"),
  "history.redo": one("Redo"),
  "selection.all": one("Select All"),
  "selection.none": one("Deselect All"),
  "view.search": one("Find…"),
  // View
  "order.alike": one("Most Alike"),
  "order.nearest_color": one("Closest Color"),
  "order.best_match": one("Best Match"),
  "order.newest": one("Newest First"),
  "order.oldest": one("Oldest First"),
  "order.by_color": one("By Color"),
  "kinds.all": one("All Kinds"),
  "kinds.image": one("Images"),
  "kinds.gif": one("GIFs"),
  "kinds.video": one("Videos"),
  "kinds.url": one("Links"),
  "kinds.post": one("Posts"),
  "kinds.note": one("Notes"),
  "kinds.file": one("Files"),
  "cards.small": one("Small"),
  "cards.medium": one("Medium"),
  "cards.large": one("Large"),
  "everything.see": one("See Everything"),
  "everything.keep": one("Keep as Picture"),
  "view.play": one("Play"),
  "focus.inspector": { titles: ["Show Inspector", "Hide Inspector"] },
  "rail.toggle": { titles: RAIL_TOGGLE },
  "text.larger": one("Larger Text"),
  "text.smaller": one("Smaller Text"),
  "board.present": one("Present"),
  "palette.open": one("Command Palette…"),
  // Go
  "mode.library": one("Library"),
  "mode.collections": one("Collections"),
  "mode.boards": one("Boards"),
  "view.all": one("All"),
  "view.inbox": one("Inbox"),
  "view.rediscover": one("Rediscover"),
  "view.hidden": one("Hidden"),
  "view.trash": one("Trash"),
  "inbox.sort": one("Sort Into Collections"),
  "focus.page": one("Go to Page…"),
  // Window
  "selection.inSight": one("Keep in Sight"),
  // Help
  "library.sample": one("Sample Library"),
};

/** The title of `command` for its state (`on`: the rail is hidden, for "rail.toggle"). */
export function menuTitle(command: string, on = false): string {
  const entry = MENU_BAR[command];
  if (!entry) throw new Error(`no menu bar item for ${command}`);
  return on ? entry.titles[1] : entry.titles[0];
}

// What the host refuses in a title (`MainMenu.setMenuItems`, the whole list at once): control and
// format characters (the joiners an emoji or a script keeps through `cleanName` among them),
// separators, private-use and unassigned characters.
const REFUSED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Cn}]/u;

/** File › Open in Default App names the app once the host has: "Open in Preview". */
export function openInTitle(app: OpensIn | undefined): string {
  // The host refuses a title over 80 characters or with an invisible one: cleaned and cut, and a
  // name it would still refuse is not named (one refused title would leave every item stale).
  const name = cleanName(app || undefined, 80 - "Open in ".length);
  return name && !REFUSED.test(name) ? `Open in ${name}` : menuTitle("selection.openFile");
}

/** How an item stands besides whether it can run: its turned title, its check. */
export interface MenuItemTurn {
  on?: boolean;
  checked?: boolean;
  /** A title of its own (Open in Preview), instead of the table's. */
  title?: string;
}

/**
 * View's checks, as the window's View menu checks them: the order, the kinds, the card size. And
 * Go's: the page that shows, and the place (All, Inbox, Rediscover, Hidden, Trash) when one shows
 * in the Library; in a collection, a tag or Collections no place is checked.
 */
export function viewChecks(
  order: string,
  kinds: readonly string[],
  size: string,
  mode: string,
  view: string,
): Record<string, MenuItemTurn> {
  const turns: Record<string, MenuItemTurn> = {};
  for (const command of Object.keys(MENU_BAR)) {
    const [group, id = ""] = command.split(".");
    if (group === "order") turns[command] = { checked: id === order };
    else if (group === "kinds")
      turns[command] = { checked: id === "all" ? kinds.length === 0 : kinds.includes(id) };
    else if (group === "cards") turns[command] = { checked: id === size };
    else if (group === "mode") turns[command] = { checked: id === mode };
    else if (group === "view" && command !== "view.search" && command !== "view.play")
      turns[command] = { checked: mode === "library" && id === view };
  }
  return turns;
}

/** What the page tells the host: every item, with its title and whether it can run now. */
export function menuItems(
  states: Readonly<Record<string, MenuItemTurn & { enabled: boolean }>>,
): MenuItemState[] {
  return Object.keys(MENU_BAR).map((command) => {
    const state = states[command];
    const item: MenuItemState = {
      command,
      title: state?.title ?? menuTitle(command, state?.on ?? false),
      enabled: state?.enabled ?? false,
    };
    if (state?.checked !== undefined) item.checked = state.checked;
    return item;
  });
}

/** The shell's side of the menu bar, read whenever something may have turned. */
export interface MenuBarView {
  /** No library is open: nothing in the page can run. */
  closed: boolean;
  /** A text field has focus. */
  editing: boolean;
  turns: Readonly<Record<string, MenuItemTurn>>;
}

/**
 * Each item enabled exactly when its registry command can run, and never while no library is
 * open (but for opening another) or a dialog is over the library (where no key acts on it either). Go's pages are never
 * dimmed for being the one that shows: they carry a check instead (`viewChecks`).
 */
export function menuStates(
  view: MenuBarView,
  available: (command: string) => boolean,
  dialog: boolean,
): Record<string, MenuItemTurn & { enabled: boolean }> {
  const out: Record<string, MenuItemTurn & { enabled: boolean }> = {};
  for (const command of Object.keys(MENU_BAR)) {
    // The way out of having none.
    const locked = (view.closed && command !== "library.openAnother") || dialog;
    const here = command.startsWith("mode.");
    out[command] = { ...view.turns[command], enabled: !locked && (here || available(command)) };
  }
  return out;
}

/**
 * Keeps the menu bar told, once per frame at most and only when something changed: after every
 * render of the shell, which draws this with it, a change in the registry, a focus change and the end of a
 * key or a click. It shows nothing.
 */
export function MenuBar({
  setMenuItems,
  read,
}: {
  setMenuItems: HostServices["setMenuItems"];
  read(): MenuBarView;
}): null {
  const latest = useRef(read);
  latest.current = read;
  const poke = useRef(() => {});
  useEffect(() => {
    if (!setMenuItems) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = "";
    const send = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      timer = undefined;
      const view = latest.current();
      const items = menuItems(menuStates(view, (id) => paletteCommands.available(id), modalOpen()));
      const said = JSON.stringify([items, view.editing]);
      if (said === last) return;
      last = said;
      setMenuItems(items, view.editing);
    };
    const later = () => {
      if (timer !== undefined) return;
      frame = requestAnimationFrame(send);
      // A window that cannot be seen (covered, the screen locked) gets no frames; the menu bar
      // is told anyway.
      timer = setTimeout(send, 100);
    };
    poke.current = later;
    later();
    const off = paletteCommands.subscribe(later);
    const events = ["focusin", "focusout", "keyup", "pointerup"] as const;
    for (const e of events) window.addEventListener(e, later, true);
    return () => {
      poke.current = () => {};
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      off();
      for (const e of events) window.removeEventListener(e, later, true);
    };
  }, [setMenuItems]);
  // Every render of the shell: its state may have turned.
  useEffect(() => poke.current());
  return null;
}
