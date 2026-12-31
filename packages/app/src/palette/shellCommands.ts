// The palette's own list: going somewhere, and what the toolbar does. The window registers the
// commands the menu bar needs from the start (builtins.ts); these come with the palette.

import {
  Bot,
  EyeOff,
  FolderInput,
  GalleryVerticalEnd,
  Image as ImageIcon,
  Images,
  Inbox,
  Layers,
  LayoutDashboard,
  Library,
  type LucideIcon,
  Maximize2,
  Play,
  Plus,
  Proportions,
  Redo2,
  Search,
  Settings,
  Share,
  SquareCheck,
  Trash2,
  Undo2,
} from "lucide-react";
import { EverythingIcon } from "../shell/everythingIcon.ts";
import { searchIn } from "../shell/labels.ts";
import { LEAVE_SAMPLES, TRY_SAMPLES } from "../shell/startWords.ts";
import type { EverythingChoice } from "../shell/useEverything.ts";
import {
  CARD_SIZE_LABELS,
  CARD_SIZES,
  type CardSize,
  type FixedView,
  KEEP_AS_PICTURE,
  MODES,
  type Mode,
  PLAY,
  SEE_EVERYTHING,
  WALL_ORDER_LABELS,
  WALL_ORDERS,
  type WallOrder,
} from "../shell/views.ts";
import { type PaletteCommand, usePaletteCommands } from "./registry.ts";

const ORDER_KEYWORDS: Record<WallOrder, string[]> = {
  color: ["wall", "rainbow", "hue"],
  likeness: ["wall", "alike", "similar", "neighbors", "map"],
  time: ["wall", "timeline", "years", "months", "date"],
};

export interface ShellCommandActions {
  /** The page that shows; null while a board is open over it. */
  mode(): Mode | null;
  setMode(mode: Mode): void;
  showView(view: FixedView): void;
  setSize(size: CardSize): void;
  /** Everything in the view at once; absent where this view cannot be seen so. */
  everything?: EverythingChoice | undefined;
  /** Opens the panel of its picture; absent unless everything stands there. */
  keepAsPicture?: (() => void) | undefined;
  /** Plays what the grid shows; absent where there is nothing to play. */
  play?: (() => void) | undefined;
  add(): void;
  /** Bring In a Folder…; absent where the host names no folders. */
  bringIn?: (() => void) | undefined;
  /** Undoes this session's latest change; `canUndo` says whether there is one. */
  undo(): void;
  canUndo(): boolean;
  redo(): void;
  canRedo(): boolean;
  focusSearch(): void;
  /** Where the search looks, as its field says it. */
  searchPlace(): string;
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
  /** Settings, on its first page or on Agents. */
  settings(page: "general" | "agents"): void;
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
  { view: "all", label: "All", icon: Images },
  { view: "inbox", label: "Inbox", icon: Inbox },
  { view: "hidden", label: "Hidden", icon: EyeOff },
  { view: "trash", label: "Trash", icon: Trash2 },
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
      id: "library.bringIn",
      label: "Bring In a Folder…",
      keywords: ["import", "folders", "add", "directory", "eagle library"],
      icon: FolderInput,
      available: () => a.bringIn !== undefined,
      run: () => a.bringIn?.(),
      order: 21,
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
      label: searchIn(a.searchPlace().replace("the library", "the Library")),
      keywords: ["find", "filter"],
      shortcut: ["⌘", "F"],
      icon: Search,
      available: () => a.canSearch?.() ?? true,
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
        label: `Go to ${v.label}`,
        keywords: [`show ${v.label}`, "view", "library"],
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
        icon: Proportions,
        // The grid's cards and the Collections page's shelves.
        available: () => a.mode() !== null,
        run: () => a.setSize(size),
        order: 80 + i,
      }),
    ),
    {
      id: "everything.see",
      label: SEE_EVERYTHING,
      keywords: ["all", "whole", "overview", "wall", "zoom out", "color", "map"],
      shortcut: ["⌘", "0"],
      icon: EverythingIcon,
      available: () => a.everything !== undefined,
      checked: () => a.everything?.on ?? false,
      run: () => a.everything?.toggle(),
      order: 79,
    },
    ...WALL_ORDERS.map(
      (order): PaletteCommand => ({
        id: `everything.${order}`,
        label: `${SEE_EVERYTHING} by ${WALL_ORDER_LABELS[order]}`,
        keywords: ORDER_KEYWORDS[order],
        icon: EverythingIcon,
        available: () => a.everything !== undefined,
        checked: () => a.everything?.on === true && a.everything.order === order,
        run: () => a.everything?.see(order),
        order: 79.1,
      }),
    ),
    {
      id: "everything.keep",
      label: KEEP_AS_PICTURE,
      keywords: ["image", "jpeg", "export", "save", "share", "copy", "wall"],
      icon: Share,
      available: () => a.keepAsPicture !== undefined,
      run: () => a.keepAsPicture?.(),
      order: 79.5,
    },
    {
      id: "view.play",
      label: PLAY,
      keywords: ["slideshow", "show", "present", "watch", "lean back", "second display", "screen"],
      shortcut: ["⌥", "⌘", "P"],
      icon: Play,
      available: () => a.play !== undefined,
      run: () => a.play?.(),
      order: 79.7,
    },
    {
      id: "settings.open",
      label: "Settings",
      keywords: ["preferences", "options"],
      shortcut: ["⌘", ","],
      icon: Settings,
      run: () => a.settings("general"),
      order: 300,
    },
    {
      // The way to them while the toolbar has no agents button.
      id: "settings.agents",
      label: "Settings: Agents",
      keywords: ["connect", "app", "mcp", "claude", "cursor", "ai", "turn on"],
      icon: Bot,
      run: () => a.settings("agents"),
      order: 301,
    },
  ];
}

/** Registers the shell's commands while the shell is mounted. */
export function useShellCommands(actions: ShellCommandActions): void {
  usePaletteCommands(shellCommands(actions));
}
