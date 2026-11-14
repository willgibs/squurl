// The shell's own commands: only what the app already does from its toolbar, rail, grid and
// keys. Other features register theirs with `usePaletteCommands` where they live.
import {
  EyeOff,
  History,
  Inbox,
  Layers,
  LayoutGrid,
  Library,
  type LucideIcon,
  Maximize2,
  PanelsTopLeft,
  Plus,
  Search,
  SquareCheck,
  Trash2,
  Undo2,
} from "lucide-react";
import type { CardSize, FixedView, Mode } from "../shell/views.ts";
import { type PaletteCommand, usePaletteCommands } from "./registry.ts";

export interface ShellCommandActions {
  mode(): Mode;
  setMode(mode: Mode): void;
  showView(view: FixedView): void;
  setSize(size: CardSize): void;
  add(): void;
  /** Undoes this session's latest change; `canUndo` says whether there is one. */
  undo(): void;
  canUndo(): boolean;
  focusSearch(): void;
  selectAll(): void;
  /** The grid's keyboard-focused item opens in the focused view; `hasFocused` says if there is one. */
  openFocused(): void;
  hasFocused(): boolean;
}

const MODES: { mode: Mode; label: string; key: string; icon: LucideIcon }[] = [
  { mode: "library", label: "Go to Library", key: "1", icon: Library },
  { mode: "collections", label: "Go to Collections", key: "2", icon: Layers },
  { mode: "boards", label: "Go to Boards", key: "3", icon: PanelsTopLeft },
];

const VIEWS: { view: FixedView; label: string; icon: LucideIcon }[] = [
  // The rail's icons for the same rows.
  { view: "all", label: "Show All", icon: LayoutGrid },
  { view: "inbox", label: "Show Inbox", icon: Inbox },
  { view: "rediscover", label: "Show Rediscover", icon: History },
  { view: "hidden", label: "Show Hidden", icon: EyeOff },
  { view: "trash", label: "Show Trash", icon: Trash2 },
];

const SIZES: { size: CardSize; label: string }[] = [
  { size: "small", label: "Small" },
  { size: "medium", label: "Medium" },
  { size: "large", label: "Large" },
];

/** The shell's commands, built from its actions. Pure, for tests. */
export function shellCommands(a: ShellCommandActions): PaletteCommand[] {
  const inLibrary = () => a.mode() === "library";
  return [
    {
      id: "item.openFocused",
      label: "Open focused item",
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
      id: "view.search",
      label: "Search this view",
      keywords: ["find", "filter"],
      shortcut: ["⌘", "F"],
      icon: Search,
      run: a.focusSearch,
      order: 40,
    },
    ...MODES.map(
      (m, i): PaletteCommand => ({
        id: `mode.${m.mode}`,
        label: m.label,
        keywords: ["mode", "switch"],
        shortcut: ["⌘", m.key],
        icon: m.icon,
        available: () => a.mode() !== m.mode,
        run: () => a.setMode(m.mode),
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
      id: "selection.all",
      label: "Select all",
      keywords: ["selection"],
      shortcut: ["⌘", "A"],
      icon: SquareCheck,
      available: inLibrary,
      run: a.selectAll,
      order: 70,
    },
    ...SIZES.map(
      (s, i): PaletteCommand => ({
        id: `cards.${s.size}`,
        label: `Card size: ${s.label}`,
        keywords: ["cards", "grid", "zoom", "size"],
        icon: LayoutGrid,
        available: inLibrary,
        run: () => a.setSize(s.size),
        order: 80 + i,
      }),
    ),
  ];
}

/** Registers the shell's commands while the shell is mounted. */
export function useShellCommands(actions: ShellCommandActions): void {
  usePaletteCommands(shellCommands(actions));
}
