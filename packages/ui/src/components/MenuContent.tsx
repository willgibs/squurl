import { Menu as BaseMenu } from "@base-ui/react/menu";
import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
} from "react";
import type { FinalFocus } from "../modal.ts";
import { useFinalFocus, usePopupLayerClass, useRootOpen } from "../popupRoot.ts";
import { useMenuRoot } from "./Menu.tsx";
import { MenuRows } from "./MenuRows.tsx";
import { cx, Icon } from "./util.tsx";

export function MenuGroup(props: ComponentProps<typeof BaseMenu.Group>): ReactElement {
  return <BaseMenu.Group {...props} />;
}

type HowClosed = Parameters<
  Extract<ComponentProps<typeof BaseMenu.Popup>["finalFocus"], (...a: never[]) => unknown>
>[0];
export interface MenuContentProps {
  children: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  className?: string;
  /**
   * What to place the menu against instead of its trigger: an element, or a point (a context
   * menu opened at the pointer). Such a menu opens below or above it when there is room; with room
   * for it on neither side it moves along, over the anchor, until every row is inside the window.
   */
  anchor?: ComponentProps<typeof BaseMenu.Positioner>["anchor"];
  /**
   * Where focus goes when the menu closes; by default its trigger. It stays where it is when the
   * person has gone on to another menu, a field or a dialog by then.
   */
  finalFocus?: FinalFocus<HowClosed> | undefined;
  /** The menu's accessible name, when it has no trigger to take one from. */
  label?: string;
  /** Marks for whoever looks for the menu in the page, on its popup. */
  [mark: `data-${string}`]: string | undefined;
}

/** The keys an event may carry for each key a row can show (its `shortcut`, after modifiers). */
const SHOWN_KEYS: Readonly<Record<string, readonly string[]>> = {
  "⌫": ["backspace", "delete"],
  "⌦": ["delete"],
  Space: [" "],
  "←": ["arrowleft"],
  "→": ["arrowright"],
  "↑": ["arrowup"],
  "↓": ["arrowdown"],
  "↵": ["enter"],
  "+": ["+", "="],
  "−": ["-"],
};

/**
 * Whether a key press is the shortcut a row shows ("⌘⌫", "⌥←", "F2", "Space"): the same key with
 * exactly its modifiers (⌃ ⌥ ⇧ ⌘). "+" is typed with Shift or without (⌘= is ⌘+).
 */
export function isShownKey(
  shortcut: string,
  e: Pick<globalThis.KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): boolean {
  const mods = /^[⌃⌥⇧⌘]*/u.exec(shortcut)?.[0] ?? "";
  const key = shortcut.slice(mods.length);
  if (!key) return false;
  const keys = SHOWN_KEYS[key] ?? [key.toLowerCase()];
  return (
    keys.includes(e.key.toLowerCase()) &&
    e.metaKey === mods.includes("⌘") &&
    e.ctrlKey === mods.includes("⌃") &&
    e.altKey === mods.includes("⌥") &&
    (key === "+" || e.shiftKey === mods.includes("⇧"))
  );
}

/**
 * While a menu is open, a key shown on one of its rows runs that row and closes the menu, as in a
 * macOS context menu: the row's own click, on what the menu is for. The key is taken either way,
 * so nothing behind the menu (the grid, the menu bar) acts on it too; a dimmed row's key does
 * nothing. Keys no row shows are left to the page, which takes those that act on items. Space
 * chooses the highlighted row (Base UI's); with none highlighted it is Quick Look's, where shown.
 */
function runShownKey(popup: HTMLElement, e: globalThis.KeyboardEvent, ran: { done: boolean }) {
  if (e.defaultPrevented || e.isComposing || !popup.isConnected) return;
  if (popup.hasAttribute("data-closed") || popup.hasAttribute("data-ending-style")) return;
  if (e.key === " " && popup.querySelector("[data-highlighted]")) return;
  for (const row of popup.querySelectorAll<HTMLElement>("[data-sq-keys]")) {
    if (row.closest("[role='menu']") !== popup) continue;
    if (!isShownKey(row.dataset.sqKeys ?? "", e)) continue;
    // Taken, not stopped: the page's own listeners see a taken key and leave it.
    e.preventDefault();
    // A held key repeats: the row runs once, and the repeats while the menu leaves do nothing.
    if (e.repeat || ran.done || row.getAttribute("aria-disabled") === "true") return;
    if (row.hasAttribute("data-disabled")) return;
    ran.done = true;
    row.click();
    return;
  }
}

/**
 * A menu of actions (recipes §14): the overlay surface with 30 px rows like
 * the rail, highlighted with the neutral current fill. Arrow keys move, Enter picks, typing
 * jumps to a matching item, Escape closes and returns focus to the trigger. A key a row shows
 * runs that row (`runShownKey`). Base UI's Root stands here, with what it opens; the trigger, in
 * the window from its first frame, reaches it through the menu's handle.
 */
export function MenuContent({
  children,
  side = "bottom",
  align = "start",
  sideOffset = 6,
  className,
  anchor,
  finalFocus,
  label,
  ...marks
}: MenuContentProps): ReactElement {
  const menu = useMenuRoot();
  const open = useRootOpen(menu);
  const layer = usePopupLayerClass();
  const focusAfter = useFinalFocus(finalFocus);
  // On the window, ahead of the page's own keys, from the moment the menu shows: focus moves into
  // it a frame or more later, and a key pressed before then is still the menu's.
  const shownKeys = useCallback((popup: HTMLDivElement | null) => {
    if (!popup) return;
    const ran = { done: false };
    const onKey = (e: globalThis.KeyboardEvent) => runShownKey(popup, e, ran);
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <BaseMenu.Root
      {...menu.props}
      handle={menu.handle}
      open={open}
      onOpenChange={menu.onOpenChange}
      actionsRef={menu.actionsRef}
    >
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          className={layer}
          side={side}
          align={align}
          sideOffset={sideOffset}
          // `sticky` is Base UI's word for letting the menu come off its anchor: without it a menu
          // too tall for either side only shrinks to the larger one and scrolls. A menu under its
          // own trigger keeps off it: the click that opened it would end on a row.
          {...(anchor ? { anchor, sticky: true } : {})}
        >
          <BaseMenu.Popup
            {...marks}
            ref={shownKeys}
            className={cx("sq-glass sq-menu", className)}
            data-material="overlay"
            finalFocus={focusAfter}
            {...(label ? { "aria-label": label } : {})}
          >
            <MenuRows>{children}</MenuRows>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export interface MenuItemProps {
  children: ReactNode;
  icon?: ReactNode;
  /** After the label: the check of a row that stands among rows without one. */
  end?: ReactNode;
  /** Shown at the right in secondary text, e.g. "⌘⌫"; pressed while the menu is open, it runs
   * the row (`isShownKey` reads it). */
  shortcut?: string;
  onClick?: () => void;
  disabled?: boolean;
  label?: string;
  /** A tooltip: why a disabled row cannot be chosen. */
  title?: string | undefined;
  /** One choice of several (a size, a sort): the item becomes a menuitemradio with this state. */
  checked?: boolean;
  /**
   * With `checked`: one of several choices that may be ticked together (the kinds to show). The
   * item becomes a menuitemcheckbox, picking it leaves the menu open, and a double click acts once.
   */
  multiple?: boolean;
  /**
   * With `checked` and not `multiple`: a menuitemcheckbox that still closes the menu when picked
   * (a collection the item is in, in "Add to Collection").
   */
  checkbox?: boolean;
  /**
   * What this does takes the focus itself: a field to type in, a dialog, another page. Say so
   * wherever that is so. The menu asks where the focus goes a moment before it moves it there, and
   * a field that comes in between would lose the focus again, and close.
   */
  takesFocus?: boolean;
}

export function MenuItem({
  children,
  icon,
  end,
  shortcut,
  onClick,
  disabled,
  label,
  title,
  checked,
  multiple = false,
  checkbox = false,
  takesFocus = false,
}: MenuItemProps): ReactElement {
  const { takeFocus } = useMenuRoot();
  // The second click of a double click on an item that stays open would undo the first.
  const once =
    onClick && multiple
      ? (e: MouseEvent) => {
          if (e.detail < 2) onClick();
        }
      : onClick && takesFocus
        ? () => {
            takeFocus();
            onClick();
          }
        : onClick;
  return (
    <BaseMenu.Item
      className="sq-menu-item"
      disabled={disabled ?? false}
      closeOnClick={!multiple}
      {...(once ? { onClick: once } : {})}
      {...(multiple
        ? {
            // A held Return or Space repeats its key; only the first press ticks.
            onKeyDown: (e: KeyboardEvent) => {
              if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
            },
          }
        : {})}
      {...(label ? { label } : {})}
      {...(title ? { title } : {})}
      {...(shortcut ? { "data-sq-keys": shortcut } : {})}
      {...(checked === undefined
        ? {}
        : {
            role: multiple || checkbox ? "menuitemcheckbox" : "menuitemradio",
            "aria-checked": checked,
          })}
    >
      {icon}
      <span className="sq-menu-label">{children}</span>
      {end}
      {/* The row's visible name is its accessible name; the shortcut is shown, not read. */}
      {shortcut ? (
        <span className="sq-menu-shortcut" aria-hidden="true">
          {shortcut}
        </span>
      ) : null}
    </BaseMenu.Item>
  );
}

export function MenuSeparator(): ReactElement {
  return <BaseMenu.Separator className="sq-menu-separator" />;
}

export function MenuGroupLabel({ children }: { children: ReactNode }): ReactElement {
  return <BaseMenu.GroupLabel className="sq-menu-group-label">{children}</BaseMenu.GroupLabel>;
}

export interface MenuSubmenuProps {
  /** The row's visible name, which is also its accessible name. */
  label: string;
  /** The submenu's rows. */
  children: ReactNode;
  icon?: ReactNode;
  /** Dimmed: the row stays in the menu but does not open. */
  disabled?: boolean;
  /** Opens with the menu (stories). */
  defaultOpen?: boolean;
  className?: string;
}

/**
 * A row that opens a second menu beside it (Base UI's submenu): → or a hover opens it, ← or
 * Escape closes it. The second menu is the same overlay surface, its first row level with the
 * row that opened it and its edge just over the first menu's.
 */
export function MenuSubmenu({
  label,
  children,
  icon,
  disabled = false,
  defaultOpen,
  className,
}: MenuSubmenuProps): ReactElement {
  const layer = usePopupLayerClass();
  return (
    <BaseMenu.SubmenuRoot {...(defaultOpen ? { defaultOpen } : {})}>
      <BaseMenu.SubmenuTrigger className="sq-menu-item" disabled={disabled}>
        {icon}
        <span className="sq-menu-label">{label}</span>
        <span className="sq-menu-chevron" aria-hidden="true">
          <Icon icon={ChevronRight} size={12} />
        </span>
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          className={layer}
          side="right"
          align="start"
          sideOffset={-6}
          alignOffset={-6}
        >
          <BaseMenu.Popup
            className={cx("sq-glass sq-menu", className)}
            data-material="overlay"
            aria-label={label}
            // A row chosen here closes the whole menu: the first menu says where focus goes
            // (a dialog the row opened keeps it).
            finalFocus={false}
          >
            <MenuRows>{children}</MenuRows>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}
