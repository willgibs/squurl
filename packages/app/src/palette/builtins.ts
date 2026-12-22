// The shell's own commands: only what the app already does from its toolbar, rail, grid and
// keys. Other features register theirs with `usePaletteCommands` where they live.
import type { ItemKind } from "@squurl/api/types";
import {
  ArrowDownUp,
  ExternalLink,
  EyeOff,
  FolderOpen,
  FolderPlus,
  GalleryVerticalEnd,
  Image as ImageIcon,
  Inbox,
  Layers,
  LayoutDashboard,
  LayoutGrid,
  Library,
  ListFilter,
  type LucideIcon,
  Maximize2,
  PanelRight,
  Plus,
  Redo2,
  Search,
  SquareCheck,
  SquareX,
  SunMoon,
  Trash2,
  Undo2,
} from "lucide-react";
import type { Appearance } from "../host.ts";
import { LEAVE_SAMPLES, TRY_SAMPLES } from "../shell/firstLaunch.ts";
import { cleanName } from "../shell/labels.ts";
import {
  ALIKE_LABEL,
  CARD_SIZE_LABELS,
  CARD_SIZES,
  type CardSize,
  CLOSEST_LABEL,
  type FixedView,
  KINDS,
  MODES,
  type Mode,
  ORDER_LABELS,
  ORDERS,
  type ViewOrder,
} from "../shell/views.ts";
import { type PaletteCommand, usePaletteCommands } from "./registry.ts";

export interface ShellCommandActions {
  /** The page that shows; null while a board is open over it. */
  mode(): Mode | null;
  setMode(mode: Mode): void;
  showView(view: FixedView): void;
  setSize(size: CardSize): void;
  add(): void;
  /** Undoes this session's latest change; `canUndo` says whether there is one. */
  undo(): void;
  canUndo(): boolean;
  redo(): void;
  canRedo(): boolean;
  focusSearch(): void;
  /** False while the start stands in the search's place. Absent: always. */
  canSearch?(): boolean;
  /** Everything in the grid, or on the open board. */
  selectAll(): void;
  /** Rediscover: a few old saves a day, one at a time; `inRediscover` while it is open. */
  rediscover(): void;
  inRediscover(): boolean;
  /** The grid's keyboard-focused item opens in the focused view; `hasFocused` says if there is one. */
  openFocused(): void;
  hasFocused(): boolean;
  /** The sample library at run time: "open" while it shows; null where it cannot open. */
  samples?(): "open" | "closed" | null;
  toggleSamples?(): void;
}

const MODE_ICONS: Record<Mode, LucideIcon> = {
  library: Library,
  collections: Layers,
  boards: LayoutDashboard,
};

const VIEWS: { view: FixedView; label: string; icon: LucideIcon }[] = [
  // The rail's icons for the same rows.
  { view: "all", label: "Show All", icon: LayoutGrid },
  { view: "inbox", label: "Show Inbox", icon: Inbox },
  { view: "hidden", label: "Show Hidden", icon: EyeOff },
  { view: "trash", label: "Show Trash", icon: Trash2 },
];

/** The shell's commands, built from its actions. Pure, for tests. */
export function shellCommands(a: ShellCommandActions): PaletteCommand[] {
  const inLibrary = () => a.mode() === "library";
  return [
    {
      id: "item.openFocused",
      label: "Open Focused Item",
      keywords: ["focus", "view", "show"],
      shortcut: ["↵"],
      icon: Maximize2,
      available: () => inLibrary() && a.hasFocused(),
      run: a.openFocused,
      order: 10,
    },
    {
      id: "library.add",
      label: "Add",
      keywords: ["import", "files", "new", "upload"],
      icon: Plus,
      run: a.add,
      order: 20,
    },
    {
      // The empty library's third button, and its way back (Help › Sample Library).
      id: "library.sample",
      label: a.samples?.() === "open" ? LEAVE_SAMPLES : TRY_SAMPLES,
      keywords: ["sample", "example", "demo", "leave"],
      icon: ImageIcon,
      available: () => (a.samples?.() ?? null) !== null,
      run: () => a.toggleSamples?.(),
      order: 25,
    },
    {
      id: "history.undo",
      label: "Undo",
      keywords: ["revert"],
      shortcut: ["⌘", "Z"],
      icon: Undo2,
      available: a.canUndo,
      run: a.undo,
      order: 30,
    },
    {
      id: "history.redo",
      label: "Redo",
      keywords: ["again"],
      shortcut: ["⇧", "⌘", "Z"],
      icon: Redo2,
      available: a.canRedo,
      run: a.redo,
      order: 31,
    },
    {
      id: "view.search",
      label: "Search This View",
      keywords: ["find", "filter"],
      shortcut: ["⌘", "F"],
      icon: Search,
      available: () => a.mode() !== null && (a.canSearch?.() ?? true),
      run: a.focusSearch,
      order: 40,
    },
    ...MODES.map(
      (m, i): PaletteCommand => ({
        id: `mode.${m.id}`,
        label: `Go to ${m.label}`,
        keywords: ["mode", "switch"],
        shortcut: ["⌘", `${i + 1}`],
        icon: MODE_ICONS[m.id],
        available: () => a.mode() !== m.id,
        run: () => a.setMode(m.id),
        order: 50 + i,
      }),
    ),
    ...VIEWS.map(
      (v, i): PaletteCommand => ({
        id: `view.${v.view}`,
        label: v.label,
        keywords: ["go", "view", "library"],
        icon: v.icon,
        run: () => a.showView(v.view),
        order: 60 + i,
      }),
    ),
    {
      id: "view.rediscover",
      label: "Rediscover",
      keywords: ["go", "old", "again", "today", "forgotten", "random"],
      shortcut: ["⇧", "⌘", "R"],
      icon: GalleryVerticalEnd,
      available: () => !a.inRediscover(),
      run: a.rediscover,
      order: 62,
    },
    {
      id: "selection.all",
      label: "Select All",
      keywords: ["selection"],
      shortcut: ["⌘", "A"],
      icon: SquareCheck,
      available: () => a.mode() === null || inLibrary(),
      run: a.selectAll,
      order: 70,
    },
    ...CARD_SIZES.map(
      (size, i): PaletteCommand => ({
        id: `cards.${size}`,
        label: `Card Size: ${CARD_SIZE_LABELS[size]}`,
        keywords: ["cards", "grid", "zoom", "size"],
        icon: LayoutGrid,
        // The grid's cards and the Collections page's shelves.
        available: () => a.mode() !== null,
        run: () => a.setSize(size),
        order: 80 + i,
      }),
    ),
  ];
}

/**
 * The window's commands the palette had not listed (the menu bar runs them too): each calls what
 * its built control calls, ⌘N, Escape, the card's menu, the selection's ⌘⌫, the focused view's
 * Inspector button, the View menu's orders and kinds.
 */
export interface WindowCommandActions {
  inLibrary(): boolean;
  /** ⌘N's new collection, named in place. */
  newCollection(): void;
  /** ⇧⌘N's new board: of what is selected, or empty. */
  newBoard(): void;
  /** How many saves are selected, and whether the Trash is shown (where ⌫ trashes nothing). */
  selected(): number;
  inTrash(): boolean;
  clearSelection(): void;
  trash(): void;
  /** Show in Finder for the selection's saves kept as files; absent where the host has none. */
  reveal?: { can(): boolean; run(): void } | undefined;
  /** Open in <app> for one selected save kept as a file; `app` once the host has named it. */
  openFile?: { can(): boolean; run(): void; app: string | null } | undefined;
  /** The focused view's Inspector; "none" while no view is open. */
  inspector: "none" | "shown" | "hidden";
  toggleInspector(): void;
  order(): ViewOrder;
  /** A "Like" chip is on: the Order holds "Most Alike". */
  alike(): boolean;
  /** A Color chip and no "Like" chip: the Order holds "Closest Color". */
  closest(): boolean;
  setOrder(order: ViewOrder): void;
  kinds(): readonly ItemKind[];
  setKinds(kinds: readonly ItemKind[]): void;
}

/** The window's commands, built from its actions. Pure, for tests. */
export function windowCommands(a: WindowCommandActions): PaletteCommand[] {
  const some = () => a.inLibrary() && a.selected() > 0;
  const orders: ViewOrder[] = ["alike", "nearest_color", ...ORDERS];
  const orderLabel = (o: ViewOrder) =>
    o === "alike"
      ? ALIKE_LABEL
      : o === "nearest_color"
        ? CLOSEST_LABEL
        : ORDER_LABELS[o as (typeof ORDERS)[number]];
  const orderAvailable = (o: ViewOrder) =>
    o === "alike" ? a.alike() : o === "nearest_color" ? a.closest() : true;
  const app = cleanName(a.openFile?.app ?? undefined);
  return [
    {
      id: "collection.new",
      label: "New Collection",
      keywords: ["create", "folder"],
      shortcut: ["⌘", "N"],
      icon: FolderPlus,
      run: a.newCollection,
      order: 90,
    },
    {
      id: "board.new",
      label: some() ? "New Board from Selection" : "New Board",
      keywords: ["create", "canvas", "moodboard", "arrange"],
      shortcut: ["⇧", "⌘", "N"],
      icon: LayoutDashboard,
      run: a.newBoard,
      order: 90.5,
    },
    {
      id: "selection.reveal",
      label: "Show in Finder",
      keywords: ["file", "reveal"],
      icon: FolderOpen,
      available: () => some() && (a.reveal?.can() ?? false),
      run: () => a.reveal?.run(),
      order: 91,
    },
    {
      id: "selection.openFile",
      label: app ? `Open in ${app}` : "Open in Default App",
      keywords: ["file", "app"],
      icon: ExternalLink,
      available: () => a.inLibrary() && a.selected() === 1 && (a.openFile?.can() ?? false),
      run: () => a.openFile?.run(),
      order: 92,
    },
    {
      id: "selection.trash",
      label: "Move to Trash",
      keywords: ["delete", "remove"],
      shortcut: ["⌘", "⌫"],
      icon: Trash2,
      available: () => some() && !a.inTrash(),
      run: a.trash,
      order: 93,
    },
    {
      id: "selection.none",
      label: "Clear Selection",
      keywords: ["deselect", "selection"],
      icon: SquareX,
      available: some,
      run: a.clearSelection,
      order: 94,
    },
    {
      id: "focus.inspector",
      label: a.inspector === "shown" ? "Hide Inspector" : "Show Inspector",
      keywords: ["details", "info"],
      shortcut: ["⌘", "I"],
      icon: PanelRight,
      available: () => a.inspector !== "none",
      run: a.toggleInspector,
      order: 95,
    },
    ...orders.map(
      (o, i): PaletteCommand => ({
        id: `order.${o}`,
        label: `Order: ${orderLabel(o)}`,
        keywords: ["order", "sort"],
        icon: ArrowDownUp,
        available: () => a.inLibrary() && orderAvailable(o),
        run: () => a.setOrder(o),
        order: 100 + i,
      }),
    ),
    {
      id: "kinds.all",
      label: "Show: All Kinds",
      keywords: ["kind", "filter"],
      icon: ListFilter,
      available: a.inLibrary,
      run: () => {
        if (a.kinds().length > 0) a.setKinds([]);
      },
      order: 110,
    },
    ...KINDS.map(
      (k, i): PaletteCommand => ({
        id: `kinds.${k.id}`,
        label: `Show: ${k.label}`,
        keywords: ["kind", "filter"],
        icon: ListFilter,
        available: a.inLibrary,
        checked: () => a.kinds().includes(k.id),
        run: () => {
          const now = a.kinds();
          a.setKinds(now.includes(k.id) ? now.filter((x) => x !== k.id) : [...now, k.id]);
        },
        order: 111 + i,
      }),
    ),
  ];
}

/** Registers the shell's commands while the shell is mounted. */
export function useShellCommands(actions: ShellCommandActions): void {
  usePaletteCommands(shellCommands(actions));
}

/** Settings › General's three choices, by the words the palette finds them by. */
const APPEARANCE: { appearance: Appearance; label: string; keywords: string[] }[] = [
  {
    appearance: "system",
    label: "System",
    keywords: ["auto", "automatic", "match light or dark"],
  },
  { appearance: "light", label: "Light", keywords: ["light mode", "light theme", "day"] },
  { appearance: "dark", label: "Dark", keywords: ["dark mode", "dark theme", "night"] },
];

/**
 * The whole app's appearance, as Settings › General chooses it: "light" and "dark" find their
 * own and System, which follows the Mac between them; "appearance", "theme" and "mode" find all
 * three. Pure, for tests.
 */
export function appearanceCommands(
  current: () => Appearance,
  choose: (next: Appearance) => void,
): PaletteCommand[] {
  return APPEARANCE.map(
    (a, i): PaletteCommand => ({
      id: `appearance.${a.appearance}`,
      label: `Appearance: ${a.label}`,
      keywords: ["appearance", "theme", "mode", "color scheme", ...a.keywords],
      icon: SunMoon,
      checked: () => current() === a.appearance,
      run: () => choose(a.appearance),
      order: 200 + i,
    }),
  );
}
