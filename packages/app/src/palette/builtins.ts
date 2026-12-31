// The shell's own commands: only what the app already does from its toolbar, rail, grid and
// keys. Other features register theirs with `usePaletteCommands` where they live.
import type { ItemKind } from "@squurl/api/types";
import {
  AArrowDown,
  AArrowUp,
  ArrowDownUp,
  Columns2,
  ExternalLink,
  Eye,
  EyeOff,
  FileOutput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Inbox,
  LayoutDashboard,
  ListFilter,
  PanelRight,
  PictureInPicture2,
  SearchCheck,
  SquareX,
  SunMoon,
  Trash2,
  UserPen,
} from "lucide-react";
import type { Appearance, TextSize } from "../host.ts";
import { getWords } from "../links/board.ts";
import { cleanName } from "../shell/labels.ts";
import { textSizeBeside } from "../shell/textSizes.ts";
import {
  ALIKE_LABEL,
  ALIKE_ORDERS,
  KINDS,
  kindsOffered,
  ORDER_LABELS,
  ORDERS,
  SEARCH_ORDERS,
  type SearchOrder,
  type ViewOrder,
} from "../shell/views.ts";
import type { PaletteCommand } from "./registry.ts";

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
  /** ⌘S: keeps the search that is on, or the change to the kept one that shows. */
  search: { can(): boolean; changed: boolean; keep(): void; keepAsNew(): void };
  /** Saves the collection that is open as one file; absent where the host writes none. */
  saveCollection?: { can(): boolean; run(): void } | undefined;
  /** New items go to the collection that shows, or in the Inbox to it again. */
  saveHere: { can(): boolean; on(): boolean; run(): void };
  /** How many saves are selected, and whether the Trash is shown (where ⌫ trashes nothing). */
  selected(): number;
  inTrash(): boolean;
  clearSelection(): void;
  /** Hides what is selected, or unhides it where Hidden is shown. */
  inHidden(): boolean;
  hide(): void;
  /** Asks who made what is selected. */
  setMaker(): void;
  trash(): void;
  /** Show in Finder for the selection's saves kept as files; absent where the host has none. */
  reveal?: { can(): boolean; run(): void } | undefined;
  /** Keep in Sight for the selection's pictures and videos; absent where the host has no windows. */
  inSight?: { can(): boolean; run(): void } | undefined;
  /** Two to four chosen pictures, looked at together. */
  compare: { can: boolean; start(): void };
  /** Get Picture for the link that is open, or the links selected; absent where none is to be had. */
  pictures?: { count(): number; run(): void } | undefined;
  /** Open in <app> for one selected save kept as a file; `app` once the host has named it. */
  openFile?: { can(): boolean; run(): void; app: string | null } | undefined;
  /** The focused view's Inspector; "none" while no view is open. */
  inspector: "none" | "shown" | "hidden";
  toggleInspector(): void;
  order(): ViewOrder;
  /** A "Like" chip is on: the Order holds "Most Alike". */
  alike(): boolean;
  /** The orders the search brings: "Closest Color" under a Color chip, "Best Match" with words. */
  searchOrders(): readonly SearchOrder[];
  setOrder(order: ViewOrder): void;
  kinds(): readonly ItemKind[];
  setKinds(kinds: readonly ItemKind[]): void;
  /** The library holds a post. */
  posts(): boolean;
}

/** The window's commands, built from its actions. Pure, for tests. */
export function windowCommands(a: WindowCommandActions): PaletteCommand[] {
  const some = () => a.inLibrary() && a.selected() > 0;
  const orders = ["alike", ...SEARCH_ORDERS, ...ORDERS] as const;
  const offered = (o: (typeof orders)[number]) =>
    o === "alike"
      ? a.alike()
      : (a.alike() ? ALIKE_ORDERS : ORDERS).some((s) => s === o) ||
        a.searchOrders().some((s) => s === o);
  const app = cleanName(a.openFile?.app ?? undefined);
  const pictures = a.pictures?.count() ?? 0;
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
      id: "search.keep",
      label: a.search.changed ? "Keep Change to Search" : "Keep Search",
      keywords: ["save", "smart", "filter", "remember"],
      shortcut: ["⌘", "S"],
      icon: SearchCheck,
      available: a.search.can,
      run: a.search.keep,
      order: 90.7,
    },
    {
      id: "search.keepNew",
      label: "Keep as New Search",
      keywords: ["save", "smart", "duplicate", "copy"],
      icon: SearchCheck,
      available: () => a.search.can() && a.search.changed,
      run: a.search.keepAsNew,
      order: 90.8,
    },
    {
      id: "collection.saveHere",
      label: a.saveHere.on() ? "Stop Saving New Items Here" : "Save New Items Here",
      keywords: ["current", "project", "inbox", "default", "add", "collect"],
      icon: Inbox,
      available: () => a.inLibrary() && a.saveHere.can(),
      run: a.saveHere.run,
      order: 90.85,
    },
    {
      id: "collection.saveFile",
      label: "Save Collection as File…",
      keywords: ["export", "send", "share", "mail", "airdrop", "squurl"],
      icon: FileOutput,
      available: () => a.inLibrary() && (a.saveCollection?.can() ?? false),
      run: () => a.saveCollection?.run(),
      order: 90.9,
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
      id: "selection.inSight",
      label: "Keep in Sight",
      keywords: ["reference", "float", "always on top", "above", "pin", "picture in picture"],
      icon: PictureInPicture2,
      available: () => some() && !a.inTrash() && (a.inSight?.can() ?? false),
      run: () => a.inSight?.run(),
      order: 91.5,
    },
    {
      id: "selection.compare",
      label: "Compare",
      keywords: ["side by side", "beside", "difference", "overlay", "versions"],
      shortcut: ["C"],
      icon: Columns2,
      available: () => a.compare.can,
      run: a.compare.start,
      order: 91.7,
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
      id: "selection.getPicture",
      label: getWords(pictures || 1),
      keywords: ["link", "page", "preview", "thumbnail", "fetch"],
      icon: ImageIcon,
      available: () => (a.pictures?.count() ?? 0) > 0,
      run: () => a.pictures?.run(),
      order: 92.4,
    },
    {
      id: "selection.maker",
      label: "Set Maker…",
      keywords: ["author", "artist", "credit", "by", "who made it"],
      icon: UserPen,
      // The Inspector has its own for the one that is open.
      available: () => some() && !a.inTrash() && a.inspector === "none",
      run: a.setMaker,
      order: 92.45,
    },
    {
      id: "selection.hide",
      label: a.inHidden() ? "Unhide" : "Hide",
      keywords: ["archive", "out of sight"],
      icon: a.inHidden() ? Eye : EyeOff,
      available: () => some() && !a.inTrash(),
      run: a.hide,
      order: 92.5,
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
        label: `Order: ${o === "alike" ? ALIKE_LABEL : ORDER_LABELS[o]}`,
        keywords: ["order", "sort"],
        icon: ArrowDownUp,
        available: () => a.inLibrary() && offered(o),
        run: () => a.setOrder(o),
        order: 100 + i,
      }),
    ),
    {
      id: "kinds.all",
      label: "Show: All Kinds",
      keywords: ["kind", "filter", "show all kinds"],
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
        keywords: ["kind", "filter", `show ${k.label}`],
        icon: ListFilter,
        available: () =>
          a.inLibrary() && kindsOffered(a.posts(), a.kinds()).some((o) => o.id === k.id),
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

/**
 * Larger Text and Smaller Text, a step of Settings › General's Text size each. No keys: ⌘+ and ⌘−
 * belong to what is looked at. Pure, for tests.
 */
export function textSizeCommands(
  current: () => TextSize,
  sizes: () => readonly TextSize[],
  choose: (next: TextSize) => void,
): PaletteCommand[] {
  return ([1, -1] as const).map((by): PaletteCommand => {
    const next = () => textSizeBeside(sizes(), current(), by);
    return {
      id: by === 1 ? "text.larger" : "text.smaller",
      label: by === 1 ? "Larger Text" : "Smaller Text",
      keywords: [
        "text size",
        "font size",
        "zoom",
        by === 1 ? "bigger" : "smaller",
        "accessibility",
      ],
      icon: by === 1 ? AArrowUp : AArrowDown,
      available: () => next() !== undefined,
      run: () => {
        const size = next();
        if (size !== undefined) choose(size);
      },
      order: by === 1 ? 210 : 211,
    };
  });
}
