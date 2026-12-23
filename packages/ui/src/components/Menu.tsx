import { Menu as BaseMenu } from "@base-ui/react/menu";
import { mergeProps } from "@base-ui/react/merge-props";
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useContext,
  useRef,
  useState,
} from "react";
import { PopupMovedOn, type PopupRoot, usePopupRoot } from "../modal.ts";
import { PopupLate, type Popups, usePopups } from "../popupPart.tsx";

type RootProps = ComponentProps<typeof BaseMenu.Root>;

/** What a menu's trigger and its content share: they stand apart (popupPart.tsx). */
interface MenuRoot extends PopupRoot<BaseMenu.Root.ChangeEventDetails, BaseMenu.Root.Actions> {
  handle: BaseMenu.Handle<unknown>;
  /** The rest of what the menu was given, for Base UI's Root. */
  props: Omit<RootProps, "children" | "open" | "defaultOpen" | "onOpenChange" | "actionsRef">;
}
const MenuContext = createContext<MenuRoot | null>(null);
export function useMenuRoot(): MenuRoot {
  const menu = useContext(MenuContext);
  if (!menu) throw new Error("This stands in a <Menu>.");
  return menu;
}

/**
 * Root: `open`, `defaultOpen`, `onOpenChange`. Closes when a modal surface opens over it and when
 * the menu bar runs a command (`closeMenus`).
 */
export function Menu({
  children,
  open,
  defaultOpen,
  onOpenChange,
  actionsRef,
  ...props
}: Omit<RootProps, "children" | "handle"> & { children?: ReactNode }): ReactElement {
  const root = usePopupRoot({ open, defaultOpen, onOpenChange }, actionsRef, true);
  const [handle] = useState(() => BaseMenu.createHandle<unknown>());
  return (
    <MenuContext value={{ ...root, handle, props }}>
      <PopupMovedOn value={root.movedOn}>{children}</PopupMovedOn>
      {root.late ? <PopupLate /> : null}
    </MenuContext>
  );
}

/** Pass your button through `render`. Enter, Space or Down opens the menu on the first item. */
export function MenuTrigger(props: ComponentProps<typeof BaseMenu.Trigger>): ReactElement {
  const { handle, rooted, open, press } = useMenuRoot();
  const down = useRef(false);
  if (rooted) return <BaseMenu.Trigger {...props} handle={handle} />;
  // Base UI opens a menu as the button goes down, and on a click that comes alone, from a key or a
  // screen reader. Neither is heard yet, so they are kept; that click is given again
  // (`useRootOpen`), and goes no further now.
  const early = {
    "aria-expanded": false,
    "data-popup-open": open ? "" : undefined,
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      down.current = true;
      press(e.currentTarget, e.nativeEvent);
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      const pressed = down.current;
      down.current = false;
      if (pressed) return;
      e.stopPropagation();
      press(e.currentTarget, e.nativeEvent, true);
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      down.current = false;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      if (!open) press(e.currentTarget, e.nativeEvent, true);
    },
  };
  return (
    <BaseMenu.Trigger {...mergeProps<typeof BaseMenu.Trigger>(early, props)} handle={handle} />
  );
}

// What a menu opens is drawn by its part (MenuContent.tsx), from the moment that is here.
type Of<K extends keyof Popups> = ComponentProps<Popups[K]>;
export function MenuContent(props: Of<"MenuContent">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuContent {...props} /> : null;
}
export function MenuGroup(props: Of<"MenuGroup">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuGroup {...props} /> : null;
}
export function MenuGroupLabel(props: Of<"MenuGroupLabel">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuGroupLabel {...props} /> : null;
}
export function MenuItem(props: Of<"MenuItem">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuItem {...props} /> : null;
}
export function MenuSeparator(): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuSeparator /> : null;
}
export function MenuSubmenu(props: Of<"MenuSubmenu">): ReactElement | null {
  const popups = usePopups();
  return popups ? <popups.MenuSubmenu {...props} /> : null;
}
