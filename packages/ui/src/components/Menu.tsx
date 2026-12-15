import { Menu as BaseMenu } from "@base-ui/react/menu";
import { ChevronRight } from "lucide-react";
import type { ComponentProps, KeyboardEvent, MouseEvent, ReactElement, ReactNode } from "react";
import { usePopupLayerClass, usePopupRoot } from "../modal.ts";
import { cx, Icon } from "./util.tsx";

/**
 * Root: `open`, `defaultOpen`, `onOpenChange`. Closes when a modal surface opens over it and when
 * the menu bar runs a command (`closeMenus`).
 */
export function Menu({ actionsRef, ...props }: ComponentProps<typeof BaseMenu.Root>): ReactElement {
  return <BaseMenu.Root {...props} {...usePopupRoot(props, actionsRef, true)} />;
}
/** Pass your button through `render`. Enter, Space or Down opens the menu on the first item. */
export function MenuTrigger(props: ComponentProps<typeof BaseMenu.Trigger>): ReactElement {
  return <BaseMenu.Trigger {...props} />;
}
export function MenuGroup(props: ComponentProps<typeof BaseMenu.Group>): ReactElement {
  return <BaseMenu.Group {...props} />;
}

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
  /** Where focus goes when the menu closes; by default its trigger. */
  finalFocus?: ComponentProps<typeof BaseMenu.Popup>["finalFocus"];
  /** The menu's accessible name, when it has no trigger to take one from. */
  label?: string;
}

/**
 * A menu of actions (recipes §14): the overlay surface with 30 px rows like
 * the rail, highlighted with the neutral current fill. Arrow keys move, Enter picks, typing
 * jumps to a matching item, Escape closes and returns focus to the trigger.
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
}: MenuContentProps): ReactElement {
  const layer = usePopupLayerClass();
  return (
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
          className={cx("sq-glass sq-menu", className)}
          data-material="overlay"
          {...(finalFocus !== undefined ? { finalFocus } : {})}
          {...(label ? { "aria-label": label } : {})}
        >
          {children}
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}

export interface MenuItemProps {
  children: ReactNode;
  icon?: ReactNode;
  /** Shown at the right in secondary text, e.g. "⌘⌫". */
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
}

export function MenuItem({
  children,
  icon,
  shortcut,
  onClick,
  disabled,
  label,
  title,
  checked,
  multiple = false,
  checkbox = false,
}: MenuItemProps): ReactElement {
  // The second click of a double click on an item that stays open would undo the first.
  const once =
    onClick && multiple
      ? (e: MouseEvent) => {
          if (e.detail < 2) onClick();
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
      {...(checked === undefined
        ? {}
        : {
            role: multiple || checkbox ? "menuitemcheckbox" : "menuitemradio",
            "aria-checked": checked,
          })}
    >
      {icon}
      <span className="sq-menu-label">{children}</span>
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
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}
