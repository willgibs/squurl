import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ComponentProps, KeyboardEvent, MouseEvent, ReactElement, ReactNode } from "react";
import { usePopupLayerClass, usePopupRoot } from "../modal.ts";
import { cx } from "./util.tsx";

/** Root: `open`, `defaultOpen`, `onOpenChange`. Closes when a modal surface opens over it. */
export function Menu({ actionsRef, ...props }: ComponentProps<typeof BaseMenu.Root>): ReactElement {
  return <BaseMenu.Root {...props} {...usePopupRoot(props, actionsRef)} />;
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
   * menu opened at the pointer).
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
        {...(anchor ? { anchor } : {})}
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
  /** One choice of several (a size, a sort): the item becomes a menuitemradio with this state. */
  checked?: boolean;
  /**
   * With `checked`: one of several choices that may be ticked together (the kinds to show). The
   * item becomes a menuitemcheckbox, picking it leaves the menu open, and a double click acts once.
   */
  multiple?: boolean;
}

export function MenuItem({
  children,
  icon,
  shortcut,
  onClick,
  disabled,
  label,
  checked,
  multiple = false,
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
      {...(checked === undefined
        ? {}
        : { role: multiple ? "menuitemcheckbox" : "menuitemradio", "aria-checked": checked })}
    >
      {icon}
      <span className="sq-menu-label">{children}</span>
      {shortcut ? <span className="sq-menu-shortcut">{shortcut}</span> : null}
    </BaseMenu.Item>
  );
}

export function MenuSeparator(): ReactElement {
  return <BaseMenu.Separator className="sq-menu-separator" />;
}

export function MenuGroupLabel({ children }: { children: ReactNode }): ReactElement {
  return <BaseMenu.GroupLabel className="sq-menu-group-label">{children}</BaseMenu.GroupLabel>;
}
